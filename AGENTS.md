# Abel

Application web pour le suivi quotidien d’un nourrisson : tétées, biberons, diversification, compléments, couches, bains, tire-lait, croissance, sommeil, température, notes, exercices. Pensée pour une maman qui a le bébé dans les bras : **1 action = 1 pression = donnée enregistrée immédiatement**.

Fonctionne dans le **navigateur** (téléphone ou ordinateur), y compris hors ligne. Les dates sont stockées en **UTC** et affichées en heure locale.

## Philosophie produit

- Offline-first : 3 h du matin, pas de réseau, ça doit marcher.
- Pas de recommandation médicale. Les rappels sont des règles personnalisables.
- Chaque icône Outils ouvre un **module** (écran complet : action + historique + réglages). Dans le module, l’historique du jour est **plus récent en haut**, **cliquable** (même éditeur que le journal). **Toute suppression** = 2 taps (**Supprimer** / corbeille → **Confirmer**, fond rouge léger) : journal, swipe biberon/stock, **Entrées de la période** (dashboard), album, photo bébé, exercices, co-parent / gardien — pas de boîte de dialogue (sauf effacement compte / données locales dans Profil). Un chrono **en cours** (tétée, sommeil, exercice) s’ouvre aussi à l’édition (ex. changer l’heure de début). **Sommeil en cours** : **Réveil** termine la sieste ; swipe gauche → **Annuler** → **Confirmer** (supprime l’entrée, sans noter un réveil). Cœur à droite du titre pour épingler l’outil en **Favoris** sur le dashboard (ordre de sélection, stocké en local). Si aucun favori : section Favoris avec **+** et liste déroulante pour en ajouter depuis le dashboard. Les **exercices** paramétrés sur Bébé apparaissent dans Outils (onglet Exercices) comme des outils : cœur, favori, triangle **Démarrer** à la place du + ; à la fin du décompte, sonnerie (onglet / PWA ouverte) et **entrée de journal**.
- Le dashboard répond d’abord à : « Où en est mon bébé aujourd’hui ? »

## Navigation

```
Bébé | Dashboard (accueil) ↔ Outils (bouton central) | Profil (Google)
                  ├── APPORTS | SUIVI | EXERCICES  (mémorisé en localStorage)
                  └── grille d’icônes → pages module
```

Tab bar : **Bébé** (sections en accordéon : identité, **album**, objectifs, **exercices**, **info**, horoscope, alertes, journal — panneau ouvert mémorisé en local `abel.baby-section` ; **Noter une entrée** juste au-dessus du journal) | bouton central (**Dashboard** = page d’accueil `/` ; depuis le dashboard → **Outils** `/tools` ; depuis un module → retour **Dashboard**) | **Profil** (accordéon : compte Google, co-parent, **gardien**, **accès à l’album** — choix Drive ou Mimom pour les prochaines photos, puis cases d’accès co-parent / gardien —, **Montre** (code d’appairage Wear OS), RGPD, légal).

Menu du bas en **position fixed**, **pleine largeur**. Les en-têtes de module (`←`) ramènent toujours au Dashboard. L’onglet Apports/Suivi sur Outils (et « Noter une entrée ») est un **curseur glissable** (doigt ou souris) **conservé** au retour depuis un module. Grille d’icônes sans fond, libellés gris comme le Dashboard.

Activités en cours (tétée minuteur, sommeil, tire-lait à compléter, **exercice** en décompte) : bandeau sur **Outils** (au-dessus d’Apports/Suivi) et sur **Dashboard** (sous le titre). Tap sur le bandeau ouvre le module ; boutons Terminer / Réveil / Ouvrir ; sommeil : swipe → **Annuler** (suppression, 2 taps). Un enregistrement depuis un module (couche, bain, tétée notée ou terminée, biberon, diversification, complément, température, note, croissance, tire-lait mis en stock, réveil, exercice démarré ou terminé) ramène au **Dashboard**, avec un **halo vert en dégradé** qui apparaît une fois brièvement autour de l’app. Changer de sein pendant une tétée reste dans le module. Depuis **Noter une entrée**, un minuteur ou un sommeil en cours ramène aussi au Dashboard. Une tétée ou une sieste **terminée** notée depuis Bébé reste sur la page.

## Arborescence

```
src/
  pages/          Dashboard, Outils, Bébé, Profil, modules
  components/     Layout (tab bar), ui, album
  db/             Dexie (IndexedDB) + api
  lib/            dates UTC, libellés FR, Google Identity Services, album API
```

## Hébergement

- **App web** : **https://mimom.be/** (OVH VPS — front statique + API) — **PWA installable** (standalone)
- **Miroir** : GitHub Pages — `https://vincentchauvaux.github.io/abel/`
- **API / sync** : `https://mimom.be/api/` (Node `127.0.0.1:3030`, PostgreSQL local sur le VPS)
- DNS : voir [`deploy/DNS-mimom.be.md`](deploy/DNS-mimom.be.md) (zone OVH → `51.178.44.114`)

Pages se déploie via GitHub Actions (workflow `.github/workflows/pages.yml`). Dans le repo : **Settings → Pages → Source = GitHub Actions** (pas « Deploy from a branch », sinon écran blanc / 404 sur `main.tsx`).

**mimom.be** se déploie aussi tout seul à chaque push sur `main` (workflow `.github/workflows/deploy-vps.yml`) : SSH vers le VPS, puis `deploy/bootstrap-vps.sh`. Secrets repo : `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` (clé dédiée, commande forcée côté serveur). Relance manuelle : Actions → Deploy mimom.be.

En local : `npm install && npm run dev` puis ouvrir `http://localhost:5173/abel/`.

## Modules

### Apports

| Module | Rôle |
|---|---|
| Allaitement | Une carte « Noter une tétée » + case **Minuteur** : sans case = notée immédiatement (Gauche ou Droit) ; avec case = démarre le timer sur ce sein. Pendant le chrono : **Gauche** et **Droit** restent tous deux cliquables (un seul sein à la fois) ; le chrono de séance continue, l’autre sein se met en pause et reprend au tap. Pas de bouton « Les deux » à la saisie ; si les deux seins ont servi, le journal affiche **Les deux** + durée totale. |
| Biberon | Type + heure + **quantité ml obligatoire**. **Lait maternel** en vert, **lait infantile** en ambre (puces, journal, graphe Repas, agenda). Dès qu’une quantité est saisie, un **cœur** discret (même pictogramme que les favoris d’outils) apparaît à droite **dans** le champ : tap = quantité en **favori**, proposée en bouton juste au-dessus du champ (mémorisé en local `abel.bottle-ml-favorites` ; second tap sur le cœur = retirer). Peut consommer du **stock** de lait tiré. Historique et sachets : **swipe gauche** → Supprimer → **Confirmer**. Même cœur / favoris dans **Noter une entrée**. |
| Diversification | Aliment + timestamp immédiat. |
| Compléments | Vitamine D / fer / autre, timestamp immédiat. Pas un conseil médical. |
| Tire-lait | Quantité + date → **stock** (`remainingMl`, `stockNo`). L’**ID du prochain sachet** est affiché avant l’ajout. Liste : **ID : date** + soleil (7 h–19 h) ou lune, **plus récent en haut**. Consommé via Biberon lait maternel. Stock et historique : **swipe gauche** → Supprimer → **Confirmer**. |

Sur **Bébé**, le bouton **Noter une entrée** (formulaire intelligent Apports | Suivi) est placé juste au-dessus du journal. Tétée : **Terminée** par défaut (date, début, fin, durée ; **Gauche**, **Droit** ou **Les deux** ; fin après minuit = lendemain) ; **Minuteur** démarre le chrono sur un sein. Sommeil : même saisie que l’éditeur du journal (date, début, fin, durée ; sieste qui dépasse minuit = fin le lendemain), **Terminée** par défaut ; **En cours** démarre le timer. Les modules Outils gardent le flux 1 tap dédié.

### Suivi

| Module | Rôle |
|---|---|
| Couche | Un appui = pipi, caca ou les deux. |
| Bain | Un appui = un bain noté (timestamp). Même flux 1 tap que les couches. |
| Croissance | Poids (kg), taille (cm), périmètre crânien (cm). Historique : **valeur** + **date** (Aujourd’hui / Hier / « dim. 18 oct. »), pas l’heure. Courbes poids/taille (historique ou **OMS** P3–P97 / P50) et IMC indicatif (pas un avis médical). |
| Sommeil | Start / stop, durée depuis `startedAt` / `endedAt`. Depuis **Noter une entrée** : sieste terminée (début/fin/durée) ou chrono **En cours**. |
| Température | Saisie °C uniquement ; code couleur indicatif (vert / orange / rouge). |
| Notes | Texte libre. Modes **Note** / **À faire** / **Rappel** (`remindAt`). À faire et Rappel restent sur le dashboard jusqu’à « fait » (tap) ; Rappel = notification navigateur à l’heure choisie si l’onglet ou la PWA reste ouverte (comme les rappels repas — pas de push distant). Journal : libellé « à faire » / « rappel » / « fait ». |

### Rappels repas

Règle après le dernier repas (tétée terminée ou biberon) : aucun / 1 h / 2 h / 3 h / 4 h / personnalisé (objectif Bébé + module Allaitement, même `delayMinutes`). Notification navigateur si l’onglet reste ouvert.

## Dashboard

Périodes : Aujourd’hui | 7 jours | 30 jours | Tout (curseur glissable, **collé en haut** au défilement, même contrôle qu’Apports/Suivi). Au défilement, la zone au-dessus du sélecteur (barre d’état) est **masquée** pour que le contenu ne passe pas dessous. Juste sous le sélecteur, un **récap** de l’état actuel (indépendant de la période) : phrase **Manger** (dernier biberon ou tétée, temps écoulé, **faim estimée** en % d’après l’intervalle habituel de ce bébé sur 14 jours) et phrase **Sommeil** (sieste dans X min, sieste déjà due, ou pas encore dormi / d’habitude déjà au lit). Deux jauges **Faim** et **Fatigue** se remplissent selon ces estimations. Ce n’est pas un avis médical ; s’il manque d’historique, le récap le dit.

À côté du titre **Où en est {prénom} ?**, le **pictogramme de la semaine** du calendrier Info (nuage / soleil, sans fond ni bordure), si date de naissance ; tap → Bébé **Info** collé en haut d’écran.

Cartes **Favoris** (si configurés, sinon **+** / select pour en ajouter) : raccourcis vers les outils épinglés depuis chaque module (cœur à droite du titre) — **tap sur la ligne** ouvre le module ; **+** aussi si un choix est requis (tétée, couche, biberon…) ; **sommeil** et **exercices** : triangle **Démarrer** / carré **Arrêter** (décompte exercice dans la ligne ; sonnerie à la fin). Les activités en cours sont aussi dans le bandeau (Terminer / Réveil). Sections **repliables** (Favoris, Graphiques, Poids et taille, Notes, Alertes, Apports, Suivi, Exercices) : tap sur le titre pour ouvrir/fermer ; **poignée de déplacement** seulement une fois refermées (ordre mémorisé en local `abel.dash-sections`). Ordre par défaut : Favoris → Graphiques → Poids et taille → Notes (fermée) → Alertes → Apports → Suivi → Exercices. **Entrées de la période** restent collées en bas et se replient comme les cartes des graphiques (même mémoire `abel.dash-chart-cards`). **Graphiques** : cartes **Résumé**, **Repas**, **Siestes** et **Couches** repliables (mémorisé en local `abel.dash-chart-cards`) ; carte **Résumé** avec **cadran 24 h en premier** (au centre : **durée de sommeil du jour**, mêmes minutes que l’outil Sommeil — sieste à cheval coupée à minuit — ou moyenne / jour ; **heures** 0 / 3 / 6 / 9 / 12 / 15 / 18 / 21 autour du cadran, **trait de l’heure actuelle** sur tous les cadrans ; sur **Jour**, l’anneau est une fenêtre glissante **now−24 h → now**, y compris la veille ; **fondu** vers le moment présent pour marquer la couture ; l’**agenda** Jour reste le jour calendaire) ; légende cliquable **Siestes** / **Repas** (siestes par défaut, mémorisé en local `abel.dash-clock-legend`) : on active ou désactive chaque anneau, les deux peuvent **se superposer** ; totaux et pics dans **Infos** (repliable, bas droite) ; interrupteur Cadran / **Agenda** seulement sur **Jour** et **7 j** (mémorisé en local `abel.dash-clock-view` ; aujourd’hui en haut, piste repas + piste siestes) — **pas d’agenda** sur **30 j** et **Tout**. Puis totaux par jour (**dernier jour à droite**) : sur **Jour**, un bâton par **tétée** (minutes) et par **biberon** (ml, vert lait maternel / ambre lait infantile, heure sous le bâton) et par sieste, et **camembert Couches** (pipi / caca / les deux) ; **Sommeil** en bâtons sur toutes les périodes ; **Repas** en bâtons empilés sur **7 j / 30 j / Tout** (tétées / lait maternel / lait infantile) ; sur **Tout**, 3 jours visibles, bâtons larges ; **Couches** : bâton empilé pipi / caca / les deux. Sommeil par jour = minutes réellement couvertes ce jour-là (sieste à cheval coupée à minuit). **Repas** (7 j / 30 j / Tout) : bâton empilé tétées / biberons (hauteur = nombre) ; minutes dans le segment tétées, ml dans le segment biberons. Une séance dont le **début est dans le futur** n’est pas affichée ; **durées du jour** = mêmes minutes, portion après minuit y compris une sieste commencée la veille. **Couches** (7 j / 30 j / Tout) : bâton empilé pipi / caca / les deux (mêmes couleurs que le camembert du jour). Sommeil par jour = minutes réellement couvertes ce jour-là (sieste à cheval coupée à minuit). **Repas** (7 j / Tout) : un bâton empilé tétées / biberons (hauteur = nombre, total au-dessus) ; minutes dans le segment tétées, ml dans le segment biberons s’il y en a. **Poids et taille** : bouton icône pour basculer **mesures** / **schéma OMS** (mémorisé `abel.growth-chart-view`) ; vue mesures = dates sur l’axe X, **6 dernières** visibles (scroll), pointillés si trou, **valeur dans le rond** ; vue OMS = schéma type OMS (grille + **lignes fines** percentiles **3 / 15 / 50 / 85 / 97** + **zones transparentes** vert/orange, filles/garçons mélangés) avec les mesures en points noirs selon l’âge (date de naissance requise) ; **zoom** par défaut sur **1 mois**, bouton loupe pour dézoomer 0–24 mois (`abel.growth-who-zoom`). IMC indicatif vert / orange / rouge — pas un avis médical. **Notes** (fermée par défaut) puis **Alertes** repas / sommeil / couche. Notes filtrées par période (todos ouvertes toujours visibles ; todos faites selon `doneAt`). Puis **Apports** : biberon, diversification, compléments, tire-lait (stock et tiré sur la période ; une ligne cliquable par indicateur, **+** ouvre le module). Puis **Suivi** : couches, bains, sommeil, poids/taille/PC, temp. (même format : tap = module ; sommeil : triangle / carré ; poids/taille/PC : **date** de la dernière mesure). Puis **Exercices** : une ligne par intitulé (compte sur la période, dernière heure, triangle **Démarrer** / carré **Arrêter**) ; une séance terminée (ou Relancer) est **notée dans le journal** (`exercise_sessions`). **Entrées de la période** : journal synthétique en bas de page (avatar Google à droite si l’auteur est connu) ; **tap pour modifier** (même éditeur que le journal Bébé) ; **swipe gauche** → Supprimer → **Confirmer**.

## Page Bébé

Identité du nourrisson, séparée du compte parent : **photo** (rond au-dessus du prénom, redimensionnée localement, éditable ; `+` si vide), prénom, date de naissance (`bornOn`, jour calendaire local), âge, **album photos** (proposition Google Drive, sinon VPS chiffré ; un album par bébé), **objectifs perso** (repas toutes les X h, biberon ml/cl optionnel par repas, **couche X min avant ou après le repas**), **exercices** (intitulé + durée ; tuiles dans **Outils → Exercices**, favoris, décompte, sonnerie ; séances `exercise_sessions` dans le journal), **info** (fiches de lecture traditionnelle, hors sync : calendrier des bonds 0–84 semaines, **nuages** (orage) et **soleils** (meilleur jour), semaine en cours si date de naissance ; d’autres fiches s’ajoutent progressivement ; pas un avis médical), **horoscope du jour** (API via le VPS, cache local hors ligne), lectures traditionnelles occidentale et chinoise (cinq éléments), alertes. Une phrase en petit à la fin : Mimom n’est pas un avis médical.

Le rappel repas du module Allaitement et l’objectif repas de Bébé sont la même règle (`delayMinutes`). Au sein, aucune quantité n’est demandée. Le biberon **exige** les ml à la saisie ; la quantité objectif est optionnelle sur Bébé. Le rappel couche (`diaperMinutes`, `diaperWhen` : `before` | `after`) part du dernier repas (tétée terminée ou biberon), pas de la dernière couche. Le lait tiré alimente un stock (`remainingMl`, `stockNo` visible) sélectionnable au biberon.

### Album (proposition Drive, sinon VPS chiffré)

Un album par bébé. À l’ouverture, Mimom **propose** de garder les photos ajoutées dans le **Google Drive de la personne** (`drive.file`, dossier `Mimom — {bébé}`). Elle en reste propriétaire. Elle peut refuser et laisser les photos **chiffrées** sur le VPS. Le choix est local (`abel.album-storage.{babyId}`). Ensuite, on le change dans **Profil → Accès à l’album** (lien sous les photos de l’album). Les photos déjà ajoutées ne sont pas déplacées. Sous les photos : message de partage Drive s’il y a lieu, lien **Profil → Accès à l’album**, puis **Ouvrir mon dossier Drive**. Photos **hors IndexedDB / hors sync Dexie**. Si Drive : `POST /album/prepare` ré-encode le JPEG (EXIF/GPS retirés, max 2400 px) et renvoie les octets ; Mimom ne les garde pas ; le client les envoie sur Drive. Si Mimom : fichiers **AES-256-GCM** dans `ALBUM_DIR` (défaut `/var/lib/abel/album`, chmod 700), hors webroot. Clé `ALBUM_ENCRYPTION_KEY` (32 octets hex) dans `server/.env`, dérivée par bébé (HKDF). Max 8 Mo, 400 photos. GET image VPS uniquement avec session Abel (blob côté client, pas d’URL signée). **Seul l’auteur** (`created_by`) peut supprimer une photo. Propriétaire : accès toujours. **Co-parent et gardien** : case **Profil → Accès à l’album** (propriétaire ouvre le co-parent ; un parent qui a l’album peut ouvrir un gardien). Partage Drive en lecture seule vers ces e-mails, aligné (`syncAlbumShares` : ajout une seule fois, retrait) quand l’auteur des photos rouvre l’album. Avec `drive.file`, Mimom n’affiche que les photos Drive **du compte connecté** (plus les photos VPS) ; celles des autres se voient dans Google Drive, « Partagés avec moi ». Un dossier Drive existant reste affiché même si le choix repasse sur Mimom. Galerie **masonry** par défaut, curseur d’aperçus, case **Grouper par date** (même ordre, titres de jour). **Lightbox** : une photo à la fois, glisser gauche/droite (ou flèches) pour défiler, glisser vers le bas ou ✕ pour fermer. Suppression compte propriétaire = effacement des fichiers VPS ; les fichiers Drive restent sur le compte Google.

API : `GET /album`, `PATCH /album/access`, `POST /album/prepare`, `POST /album/photos`, `GET|DELETE /album/photos/:id`. Nginx `location /api/album` (sans slash final, sinon 301 → 404) et `client_max_body_size 10m`. CORS expose `X-Photo-Taken-At`.

## Auth Google

Google Identity Services (bouton « Se connecter avec Google » sur Profil). Client ID via `VITE_GOOGLE_CLIENT_ID`.

Créer le client OAuth « Application Web » : https://console.cloud.google.com/auth/clients

Identifiants : https://console.cloud.google.com/apis/credentials

Origines JS autorisées : `https://mimom.be`, `https://www.mimom.be`, `https://vincentchauvaux.github.io` et `http://localhost:5173`.

Pour GitHub Pages : secrets repo `VITE_GOOGLE_CLIENT_ID` et `VITE_SYNC_URL` (lus par `.github/workflows/pages.yml`).

## Sync VPS

API Node (`server/`) sur `127.0.0.1:3030`, Nginx `/abel/api/`, PostgreSQL local.

- URL : `https://mimom.be/api/` (alias legacy : `https://vps-e09ed6db.vps.ovh.net/abel/api/`)
- Horoscope du jour : `GET /horoscope?sign=taurus` (proxy ohmanda / viewbits, traduction FR, repli local par jour)
- Session : `POST /session` (échange jeton Google → session Abel 90 j) ; `DELETE /session` (déconnexion)
- Suppression compte : `DELETE /account` (auth, soft-delete toutes les données liées)
- Auth : Google Identity Services pour se connecter ; le VPS échange le jeton Google (1 h) contre une **session Abel** (`POST /session`, 90 jours glissants). `DELETE /session` à la déconnexion. L’API résout Google en **IPv4 d’abord** (`dns.setDefaultResultOrder('ipv4first')`) : en IPv6, Google renvoie parfois 403 sur les certificats OAuth, et `POST /session` échoue alors en 401.
- **Source de vérité** : PostgreSQL sur le VPS quand Google est connecté. IndexedDB = cache hors ligne.
- `GET /sync` : télécharge le snapshot complet ; `POST /sync` : envoie les modifications en attente puis renvoie le snapshot.
- **Co-parent** : `GET /sharing`, `POST /invites` (`role: member`), `POST /invites/:id/accept|decline`, `DELETE /invites/:id` — invitation par e-mail Google, acceptation dans Profil, accès sync identique (1 propriétaire + 1 co-parent max).
- Photo Google : `POST /profile` (nom + photo du compte connecté) pour que Co-parent et le journal voient le même avatar.
- **Gardien** : même API avec `role: guardian` (jusqu’à 5) ; `DELETE /members/:userId` pour révoquer. Le gardien note les entrées, ne peut pas modifier identité / objectifs / liste d’exercices (`babies`, `reminderRules` ignorés au `POST /sync` ; `exerciseItems` : seulement `startedAt` ; `exerciseSessions` : saisie complète comme les autres entrées).
- **Montre Wear OS** : app native séparée (`be.mimom.wear`). Appairage sans Google sur le petit écran : la montre `POST /watch/pair/start` (code 6 chiffres, 5 min) ; le téléphone déjà connecté confirme dans **Profil → Montre** (`POST /watch/pair/confirm`) ; la montre récupère **une session Abel dédiée** via `GET /watch/pair/status`. Jamais le jeton Google. Ensuite `GET/POST /sync` comme le web. La montre ne pousse pas `babies`.
- Au démarrage (session Google + réseau) : pull VPS avant de créer un bébé vide local. Profil : boutons **Synchroniser maintenant** / **Récupérer depuis le VPS** seulement si la sync a échoué, est hors ligne ou limitée.
- Un bébé par compte Google ; un profil vide local ne remplace pas les données serveur.
- Offline-first : saisie locale immédiate, envoi dès réseau + session Google. Un **pull** VPS n’écrase pas une ligne `pending` plus récente que le serveur ; si le serveur a une version plus récente, elle remplace la copie locale. Un sommeil encore ouvert depuis plus de 24 h et absent du serveur est retiré (chrono oublié), sans inventer une heure de réveil.
- **Co-parent temps réel (onglet ouvert)** : push auto ~2 s après chaque changement (~0,6 s pour start/stop chrono) ; au retour d’onglet et toutes les 20 s : pull puis envoi du pending, pour que l’autre parent voie tétée/sommeil/tire-lait en cours. Sur mobile, **tirer vers le bas** quand on est déjà tout en haut actualise de la même façon.

Déploiement : push sur `main` (GitHub Actions) ou `GOOGLE_CLIENT_ID=... deploy/bootstrap-vps.sh` sur le VPS (clone `/opt/abel`, Postgres, PM2, Nginx). Snippet : `deploy/nginx-abel.conf.example` (déclarer `limit_req_zone` dans `http {}`).

La session Abel est stockée localement (pas le jeton Google, trop court). Sans session valide, l’app continue hors ligne. Sur Profil : rien d’alarmant si la sync est OK ; bouton Google de reconnexion seulement si la session a expiré (90 jours sans usage) ou a été révoquée.

## Légal et confidentialité

Pages accessibles depuis **Profil** ou `/legal/*` :

- **Mentions légales** — éditeur, hébergeurs (GitHub Pages + OVH).
- **Politique de confidentialité** — RGPD, finalités, droits, export/suppression (album sur Google Drive ou chiffré sur le VPS). URL Play : `https://mimom.be/privacy.html`.
- **CGU** — conditions d’utilisation.
- **Avertissement santé** — pas un dispositif médical.

Bandeau de consentement à la première visite (stockage local). Connexion Google = acceptation explicite de la sync vers le VPS.

**Profil** : export JSON, effacement local, `DELETE /account` (propriétaire = suppression bébé pour tous ; co-parent ou gardien = quitter le partage). Accordéon **Co-parent** : inviter par e-mail, accepter/refuser les invitations reçues ; liste des personnes avec accès (nom, e-mail Google, photo). Accordéon **Gardien** : inviter un compte Google qui ne peut que noter des entrées (pas modifier la fiche Bébé) ; propriétaire et co-parent peuvent révoquer un gardien.

## Co-parent

- Invitation depuis **Profil → Co-parent** par l’e-mail Google du co-parent (valable 7 jours).
- L’invité voit l’invitation dans son **Profil** (badge sur l’onglet) une fois connecté avec ce compte.
- La section Co-parent affiche le **profil** de chaque personne (nom, e-mail, photo Google).
- **Droits égaux** : saisie, sync, lecture pour les deux (1 propriétaire + 1 co-parent max).
- Tables VPS : `baby_members`, `baby_invites`, `auth_sessions`, `user_profiles` ; accès sync via membership, pas seulement `babies.user_id`.

## Gardien

- Invitation depuis **Profil → Gardien** par l’e-mail Google (valable 7 jours), par le **propriétaire ou le co-parent** (jusqu’à 5 gardiens).
- L’invité accepte dans **Profil**. Même sync que le co-parent pour les **entrées** (tétées, couches, etc.).
- **Pas de modification** de la fiche Bébé (identité, photo, date de naissance, objectifs / rappels, liste d’exercices). Lecture seule sur Identité, Objectifs et Exercices ; le réglage rappel du module Allaitement est masqué. Peut **démarrer / terminer** les comptes à rebours du dashboard (une séance est notée dans le journal).
- Peut quitter via RGPD ; le propriétaire ou le co-parent peut le retirer.
- Journal : chaque nouvelle entrée porte `createdBy` (compte Google) ; avatar à droite de la ligne (Bébé et dashboard). L’historique ancien reste sans auteur.

## Sécurité

- API en écoute `127.0.0.1` uniquement, derrière Nginx HTTPS.
- CORS restreint aux origines Abel.
- Auth Google obligatoire pour `/session` (création), `/sync`, `/sharing`, `/profile`, `/invites`, `/members`, `/album` et `DELETE /account`. `DELETE /session` révoque le jeton présenté.
- Appairage montre : `POST /watch/pair/start` et `GET /watch/pair/status` sans session (code + jeton d’attente) ; `POST /watch/pair/confirm` exige une session Abel. Table `watch_pair_codes`.
- Rate limiting API (`/horoscope`, `/sync`, `/sharing`, `/invites`, `/account`, `/session`, `/watch/pair`) + Nginx `limit_req`.
- En-têtes : `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `HSTS` (nginx).
- `VITE_GOOGLE_CLIENT_ID` via secrets — pas de Client ID en dur dans le code.
- Album : proposition `drive.file` (photos sur le Google Drive de la personne, Mimom ne les garde pas) ou, si refus, fichiers hors webroot chiffrés AES-256-GCM. Lecture VPS uniquement avec session Abel, accès co-parent/gardien par grant explicite. Seul l’auteur peut supprimer une photo. Les photos déjà sur le VPS ne sont pas déplacées.
- Pas de cookies de traçage tiers.

## Stack

| Besoin | Choix |
|---|---|
| App | React 19 + Vite (TypeScript) + PWA (`vite-plugin-pwa`) |
| UI | CSS, mobile-first, lucide-react |
| Local | IndexedDB via Dexie |
| Routing | react-router HashRouter (GitHub Pages) |
| Auth | Google Identity Services |
| Hébergement | OVH VPS (mimom.be) + miroir GitHub Pages |
| Sync | VPS OVH `vps-e09ed6db.vps.ovh.net` (Node + Postgres) |
| Backend | VPS OVH uniquement |

Pas d’app native Expo. Pas de Next.js pour la V1 web.

## PWA

Mimom est une **Progressive Web App** installable (standalone), en plus du fonctionnement navigateur déjà offline-first (IndexedDB / Dexie). Le Service Worker ne stocke **pas** les données métier ni les jetons : il ne met en cache que la coquille (HTML/JS/CSS/icônes).

### Manifest

Généré au build par `vite-plugin-pwa` (`manifest.webmanifest`) selon `VITE_BASE_PATH` :

- **mimom.be** (`VITE_BASE_PATH=/`) : `start_url` / `scope` = `/`
- **GitHub Pages** (`VITE_BASE_PATH=/abel/`) : `start_url` / `scope` = `/abel/`
- Local : `npm run dev` → `http://localhost:5173/abel/` (SW **désactivé** en dev)

`display: standalone`, `orientation: portrait`, `theme_color` `#C45C4A`, `background_color` `#F6F1EA`. Icônes existantes : `favicon-192.png` (192) et `logo.png` / `apple-touch-icon.png` (512), `any` + `maskable`.

Au lancement (avant JS puis pendant IndexedDB / sync) : écran crème, **logo Mimom centré** avec un **anneau de chargement** (dans `index.html`, retiré quand `ready`).

### Service Worker

Fichier `sw.js` (Workbox, `generateSW`) :

| Ressource | Stratégie |
|---|---|
| JS / CSS / HTML / icônes (précache, hashés) | cache-first |
| Navigation SPA | `index.html` en repli **hors** `/api/` |
| `/api/` (sync, session, sharing, invites, account, horoscope) | **NetworkOnly** — jamais en cache |
| Google Identity / Drive (`accounts.google.com`, gstatic, googleapis, googleusercontent) | **NetworkOnly** |

`skipWaiting` / `clientsClaim` **off** : une nouvelle version s’active au prochain lancement, sans recharger pendant une tétée ou un sommeil en cours. IndexedDB n’est jamais vidé par une MAJ du SW.

### Installation

- **Android / Chrome / Edge** : icône d’installation du navigateur (pas de bouton factice).
- **iOS Safari** : Partager → Sur l’écran d’accueil. Aide discrète dans **Profil → Sync et hors ligne** si on n’est pas déjà en standalone.
- **Ordinateur** : installer depuis Chrome / Edge (HTTPS).

### Hors ligne

Saisie = IndexedDB immédiat (inchangé). Le SW permet d’**ouvrir** l’app sans réseau. La sync reprend dès que le réseau et la session Abel sont là.

### Limitations iOS

- Pas de `beforeinstallprompt` : uniquement « Sur l’écran d’accueil ».
- Notifications : comme aujourd’hui, tant que l’app/PWA est ouverte (pas de push APNs).
- GIS : la connexion Google peut être plus capricieuse en standalone ; la **session Abel** (90 j) évite de se reconnecter à chaque ouverture.
- SW : iOS 16.4+ est fiable ; versions plus anciennes : Add to Home Screen sans cache SW complet.

### Test

1. `npm run build` puis `npm run preview` (ou déploiement mimom.be).
2. Chrome DevTools → Application → Manifest + Service Workers.
3. Mode airplane : recharger l’app installée, noter une couche, revenir en ligne, sync.
4. iPhone : Safari → écran d’accueil → lancement sans barre d’adresse.

Nginx (mimom.be) : `sw.js` et `manifest.webmanifest` en `Cache-Control: no-cache` (voir `deploy/nginx-mimom.be.conf.example`).

### Google Play (TWA, optionnel)

Enveloppe Android autour du site, **pas** une réécriture native. Guide : [`store/android/README.md`](store/android/README.md). Dossier Console (textes, Data safety, visuels) : [`store/android/play/README.md`](store/android/play/README.md).

- Package : **`be.mimom.twa`** (PWABuilder, septembre 2026) — défini par le `.aab`, pas par « Créer une application »
- AAB / APK : zip Play (copie locale gitignorée `store/android/Mimom.aab`)
- Fiche Play : `store/android/play/` (icône 512, bannière 1024×500, captures, `fiche.txt`)
- Confidentialité Play : `https://mimom.be/privacy.html` (`public/privacy.html`)
- Digital Asset Links : `https://mimom.be/.well-known/assetlinks.json` (source : `public/.well-known/assetlinks.json` ; 4 empreintes SHA-256 pour `be.mimom.twa` — ne pas corriger seulement le fichier serveur, le prochain déploiement l’écraserait)
- Keystore : **hors git** (`signing.keystore` + `signing-key-info.txt` du zip Play)
- Compte Play personnel : test **fermé** 12 testeurs × 14 jours avant la production
- Les mises à jour de mimom.be se voient sans republier l’AAB
- **App Store Apple** : hors périmètre (zip iOS PWABuilder = projet Xcode `be.mimom`, souvent refusé)

## Modèle de données

```
babies (name, bornOn, photoUrl)
 ├── feeding_sessions → feeding_segments
 ├── bottle_feeds (amountMl, pumpingSessionId?)
 ├── solid_foods
 ├── supplements
 ├── diaper_events
 ├── bath_events
 ├── pumping_sessions (amountMl, remainingMl, stockNo)
 ├── measurements
 ├── sleep_sessions
 ├── temperatures
 ├── notes (isTodo, doneAt, remindAt)
 ├── reminder_rules (delayMinutes, bottleMl, bottleMinutes, diaperMinutes, diaperWhen)
 ├── exercise_items (title, durationMinutes, startedAt)
 ├── exercise_sessions (exerciseItemId, title, durationMinutes, startedAt, endedAt)
 └── album_photos (photos gardées sur le VPS, chiffrées — les photos Drive n’ont pas de ligne ; pas Dexie)
```

Chaque table métier : `id` UUID, `babyId`, timestamps UTC, `deletedAt` (soft delete), `syncStatus`. Les entrées (sauf `babies` / `reminder_rules` / segments) ont `createdBy` (Google `sub`) à la création.

Page **Bébé** : sections en **accordéon** (un seul panneau ouvert à la fois, mémorisé en local `abel.baby-section` — le guidage identité / objectifs ne s’applique qu’à la 1ʳᵉ visite), identité et objectifs en lecture une fois renseignés (bouton Modifier ; un **gardien** n’a pas Modifier). **Exercices** : ajouter un intitulé + une durée (chips 5–60 min ou personnalisé) ; le gardien voit la liste sans Ajouter / Retirer, et peut lancer les décomptes depuis Outils. **Info** : calendrier des bonds et fiches du même type. Journal chronologique éditable filtré par **jour** (aujourd’hui par défaut ; date sur toute la largeur, **Tous les jours** à droite du libellé, curseur **Journal | Corbeille** ; champ vide ou **Tous les jours** = toutes les entrées, date affichée sur chaque ligne) et par type d’entrée (**Tout** coche ou décoche tous les types ; tri sur l’heure de fin pour tétées, sommeil, exercices et tire-lait chronométré), durées en **22 min** / **1 h 30 min** (comme le sommeil, pas `22:10`), **avatar** du compte à droite si l’auteur est connu. **Corbeille** : entrées soft-deleted (`deletedAt`) filtrables comme le journal ; **Restaurer** (1 tap) les remet dans le journal (tétée = segments associés ; biberon stock = retrait ml du sachet). Édition journal : tétée (sein Gauche/Droit, **Les deux** si les deux seins ont servi pendant la séance, état, **date + heures de début et de fin** : changer l’une recalcule la durée ; saisir la durée décale la fin ; sieste qui dépasse minuit = fin le lendemain), sommeil et **exercice** (même logique début/fin/durée), biberon/tire-lait (ml, début/fin/durée tire-lait), couche, bain, diversification, complément, température, mesures, notes. **Supprimer** : 1er tap = fond rouge léger + corbeille, 2e tap = effacer (évite les fausses manips ; pas de boîte de dialogue).

## Conventions agent

- Répondre **en français**.
- Mettre à jour **ce fichier** après chaque changement structurel.
- Ne pas inventer de conseils médicaux.
- 1 tap = 1 donnée. Les actions immédiates (couche, bain, etc.) ignorent un 2ᵉ appui tant que le 1er n’a pas fini (`useOnceLock`). Les démarrages chrono (sommeil, tétée, tire-lait, exercice) sont aussi sérialisés en base (`serializeByKey` dans `api.ts`) pour qu’un double tap ne crée pas deux entrées — y compris depuis Favoris / Suivi sur le dashboard.
- Dates UTC en base.
- Ne pas committer sauf demande explicite.
- Abel n’utilise que le VPS OVH `vps-e09ed6db.vps.ovh.net` (quand un backend existera). Aucun autre serveur.
