# Documentation complète — Paramétrage et conséquences (Sentinelle v1.4.40)

Ce document décrit de façon exhaustive l’ensemble des paramètres disponibles dans **Sentinelle** (intégration Home Assistant, tableau de bord et panneau de configuration) ainsi que leurs **conséquences concrètes** sur le comportement de la centrale d’alarme, la sécurité du domicile, les notifications et l’expérience utilisateur.

---

## Sommaire

1. [Administration Home Assistant de l’intégration](#1-administration-home-assistant-de-lintégration)
2. [Tableau de bord & Clavier PIN / RFID](#2-tableau-de-bord--clavier-pin--rfid)
3. [Onglet Équipements](#3-onglet-équipements)
4. [Onglet Journal](#4-onglet-journal)
5. [Onglet Médias](#5-onglet-médias)
6. [Paramètres → Modes d’armement](#6-paramètres--modes-darmement)
7. [Paramètres → Capteurs](#7-paramètres--capteurs)
8. [Paramètres → Caméras & Sirènes](#8-paramètres--caméras--sirènes)
9. [Paramètres → Diffuseurs](#9-paramètres--diffuseurs)
10. [Paramètres → Stockage](#10-paramètres--stockage)
11. [Paramètres → Utilisateurs](#11-paramètres--utilisateurs)
12. [Paramètres → Zones & Personnes](#12-paramètres--zones--personnes)
13. [Paramètres → Logiques](#13-paramètres--logiques)
14. [Paramètres → Interface](#14-paramètres--interface)
15. [Comportements de sécurité transversaux](#15-comportements-de-sécurité-transversaux)

---

## 1. Administration Home Assistant de l’intégration

Dans *Paramètres → Appareils et services → Sentinelle*, la page de l’appareil est volontairement épurée afin d’éviter l’encombrement lié aux capteurs déjà gérés dans Home Assistant. Elle expose **4 entités principales**, complétées dynamiquement par **une entité `alarm_control_panel` dédiée pour chaque zone d’alarme personnalisée** (ex. si vous créez 2 zones, vous disposez de 3 entités de contrôle : **Sentinelle** globale, **Zone 1** et **Zone 2**) :

| Section HA | Entité | Type | Rôle et conséquence |
| :--- | :--- | :--- | :--- |
| **Contrôles** | **Sentinelle** | `alarm_control_panel` | Reflète l’état temps réel de la centrale globale (`disarmed`, `arming`, `armed_home`, `armed_away`, `armed_night`, `pending`, `triggered`), expose l’attribut `zone_entities` listant toutes les entités (globale + zones) et permet le pilotage global dans les automatisations ou tableaux de bord Home Assistant. |
| **Contrôles** | **Zone \<Nom\>** *(1 par zone)* | `alarm_control_panel` | Entité dédiée créée, renommée et supprimée automatiquement selon vos zones personnalisées (*Paramètres → Zones & Personnes*). Permet de suivre et de piloter chaque zone indépendamment (code PIN requis, `ServiceValidationError` si invalide) et de créer une carte Lovelace `custom:sentinelle-card` (ou `custom:sentinelle-compact-card`) distincte par zone. |
| **Contrôles** | **Panic** | `button` | Bouton d’urgence qui déclenche immédiatement l’alarme en cas d’intrusion (`is_24h=True`) : active toutes les sirènes (politique `all`), déclenche l’enregistrement des caméras, envoie les alertes push critiques et TTS, exécute les actions sur déclenchement et journalise l’évènement. |
| **Capteurs** | **Journal** | `sensor` | Affiche le titre du **dernier évènement** enregistré dans le journal (tronqué à 250 caractères pour respecter la limite Home Assistant). Ses attributs contiennent `title`, `detail`, `timestamp`, `severity`, `source`, `type` et `count`. |
| **Configuration** | **Panneau Latéral** | `switch` | **ON** : enregistre et affiche l’entrée **Sentinelle** dans la barre latérale gauche de Home Assistant (réservée aux administrateurs `require_admin=True`). **OFF** : retire immédiatement l’entrée de la barre latérale et mémorise ce choix aux redémarrages suivants. |

### Contrôle d’accès et permissions Home Assistant
- Le panneau de configuration **Sentinelle** dans la barre latérale ainsi que toutes les commandes WebSocket de paramétrage, la gestion des utilisateurs/codes/badges, la lecture/suppression de médias (`/api/sentinelle/media/<fichier>`) et la liste complète des évènements sont **strictement réservés aux utilisateurs administrateurs Home Assistant** (`is_admin`).
- Les services `set_sensor_mode_rule`, `set_mode_config`, `scan_rfid`, `announce_tts` et `silence_sirens` vérifient également le statut administrateur lorsque `call.context.user_id` est renseigné (`Unauthorized` sinon). Les appels sans `user_id` (automatisations, scripts) et le service `trigger_panic` restent accessibles à tous.
- Le service `silence_sirens` appelle explicitement `async_silence_sirens(explicit=True)` afin de couper aussi les sirènes qui ne seraient plus suivies en mémoire (par exemple après un redémarrage).
- Un utilisateur non administrateur accédant à une carte tableau de bord intégrée ne voit que l’état de l’alarme, le clavier PIN et le bouton Panic ; toute action administrative ou lecture de secrets/badges est refusée côté serveur.
- Les métadonnées de l’intégration (`manifest.json`) référencent le mainteneur `@4ntec44` et le dépôt officiel `https://github.com/4ntec44/Sentinelle`.

### Conséquences lors d’une mise à jour
Au démarrage (`async_setup_entry`), Sentinelle purge automatiquement du registre d’entités Home Assistant toutes les anciennes entités obsolètes (capteurs individuels, capteurs de caméras, alertes binaires, sélecteurs de politique sirène et anciens switches TTS/Push/Logiques). Aucune manipulation manuelle n’est nécessaire.

---

## 2. Tableau de bord & Clavier PIN / RFID

![Tableau de bord Sentinelle (données fictives)](docs/screenshots/dashboard.jpg)

![Cartes Lovelace Sentinelle avec saisie clavier physique et touche Entrée (données fictives)](docs/screenshots/lovelace-cards.jpg)

### Fonctionnement du clavier
- **Saisie rapide en 2 étapes (tactile, souris ou clavier physique)** :
  1. Tapez votre code PIN numérique (4 à 8 chiffres) à l’écran **ou avec les touches du clavier physique** (pavé numérique, rangée supérieure AZERTY/QWERTY, `Retour arrière` pour effacer un chiffre, `Échap` pour vider le code).
  2. Touchez directement l’icône du mode souhaité (**Présent**, **Absent**, **Nuit** ou **Désarmé** — icônes séparées alignées sur la carte Lovelace `custom:sentinelle-card`), ou sélectionnez d’abord le mode puis validez avec la touche **`Entrée`** du clavier physique (ou le bouton inline `↵` affiché dès 4 chiffres saisis).
- **Bouton `X`** : efface instantanément le code en cours de saisie (remplace l’ancien bouton « Armer »).
- **Erreurs PIN & annonce vocale** : un code PIN refusé sur les services `alarm_control_panel` lève une `ServiceValidationError` affichant clairement le motif (ex. *« Code PIN invalide. »*) au lieu d’une erreur serveur HTTP 500. L’annonce vocale de désarmement énonce directement le nom de l’utilisateur (sans préfixe « PIN »).
- **Bascule directe entre modes** : si l’alarme est déjà armée (ex. **Présent**), taper le code puis cliquer sur **Nuit** ou **Absent** bascule immédiatement sans passer par un désarmement et sans délai de sortie.
- **Bouton `Panic`** : affiché pleine largeur juste après les touches `Efface`, `0` et `X` (avant le lecteur Badge RFID / NFC) ; sert à déclencher immédiatement une véritable alarme d’intrusion en cas d’urgence (`is_24h=True`, toutes les sirènes `all`, caméras, alertes push critiques/TTS, actions automatiques et journalisation).
- **Affichage pleine largeur & vue Mobile** : l’interface s’étend sur toute la largeur disponible de la fenêtre sur tous les onglets. Sur **mobile** dans Home Assistant, le bouton **menu « burger »** s’affiche à gauche du titre **Sentinelle** (`hass-toggle-menu`) pour permettre d’ouvrir le menu latéral Home Assistant et d’accéder aux autres tableaux de bord. Le **clavier PIN / RFID** est automatiquement placé juste en dessous du **bloc d’état de l’alarme** (2e position sur l’écran) afin d’offrir un accès immédiat au clavier.
- **Accès filtré aux capteurs depuis les cadres de synthèse** : cliquer sur **Ouvertures**, **Mouvements**, **Sabotage 24h** ou **Techniques 24h** (ainsi que sur un capteur affiché dans *État des capteurs*) ouvre *Paramètres → Capteurs* directement **filtré sur la catégorie sélectionnée**.
- **Cadre « Présence »** : un 5e cadre affiche le nombre d’occupants suivis actuellement présents au domicile (ex. `1/2`, sous-titre `1 présent` / `2 présents` / `Aucun présent` / `Aucune personne suivie`) selon la même règle de zone/distance que le moteur de géolocalisation, et renvoie vers *Paramètres → Zones & Personnes*.
- **Widget « Caméras en direct » cliquable** : cliquer sur l’aperçu vidéo ouvre le flux en direct (MJPEG avec repli rafraîchissement d’images) de la caméra affichée dans une **modale ajustée aux dimensions natives du flux** (bornée à la fenêtre, fermeture via bouton `X`, clic à l’extérieur ou touche `Échap`). Les flèches `<` / `>` et les points du carrousel changent de caméra sans ouvrir la modale.
- **Widget « État des capteurs »** : affiche les capteurs actifs sous le terme **détection** (et non « erreur ») afin de distinguer clairement les déclenchements normaux ou alertes de capteur.

### Conséquences en cas d’erreur ou d’accès particulier
- **Code invalide & verrouillage anti-force brute** : chaque code faux (ni PIN valide, ni invité, ni contrainte) est refusé et ajoute un évènement `warning` (*Code PIN refusé*) au journal. Après **5 codes faux en 5 minutes** pour ce compte utilisateur Home Assistant (ou le contexte partagé si aucun `user_id` n’est fourni), ou après un **plafond global de 20 échecs en 5 minutes** tous utilisateurs confondus, toutes les tentatives par code PIN sont bloquées pendant **5 minutes** (évènement et notification push `critical`). Un code valide remet le compteur du compte à zéro.
- **Code sous contrainte** : le verrouillage est vérifié **avant** le code sous contrainte (un verrou actif refuse donc aussi ce code). Hors verrouillage, l’alarme se désarme normalement en apparence (sirènes coupées, aucune annonce vocale) mais déclenche silencieusement une **alerte critique** sur les canaux configurés.
- **Actions sans code** : les badges RFID/NFC, la géolocalisation et les planifications horaires ne sont jamais bloqués par un verrouillage clavier.
- **Code invité hors période** : action refusée, évènement journalisé et notification mobile envoyée aux destinataires d’alerte configurés.
- **Scan badge RFID / NFC** : écoute l’évènement Home Assistant `tag_scanned`. Un badge actif désarme l’alarme si elle est armée/déclenchée, ou l’arme dans le **mode cible configuré sur ce badge** (ou le mode choisi explicitement) si elle est désarmée.

---

## 3. Onglet Équipements

- **Catégories réduites par défaut & bouton global `Réduire / Développer`** : à l’ouverture de l’onglet, toutes les catégories d’équipements sont **réduites par défaut** pour une lecture synthétique ; cliquez sur l’en-tête d’une catégorie pour l’ouvrir ou utilisez le bouton global pour tout déplier/replier d’un clic.
- **Affichage de la pièce réelle** : pour chaque capteur, le nom de la pièce/zone est résolu depuis les registres Home Assistant (entité → appareil → zone). Les mentions génériques (ex. `Home Assistant`) ou clés techniques brutes sont masquées.
- **Dernière interrogation** : affiche l’horodatage réel de la dernière scrutation du capteur (`lastPolledAt`), avec repli automatique sur la date de dernier changement d’état (`lastChanged`) si nécessaire.
- **Actions rapides** :
  - **Contournement (Bypass)** : ignore temporairement un capteur lors du prochain armement (utile si une fenêtre doit rester ouverte).
  - **Simulation / état en direct** : reflète immédiatement les changements d’état de Home Assistant.

---

## 4. Onglet Journal

Historique chronologique des 60 derniers évènements (changements d’état, authentifications PIN/RFID, créations/destructions de codes invités, annonces TTS, notifications push, alertes techniques/sabotage et actions de géolocalisation).
- **Sévérités** : `info`, `warning`, `critical`.
- **Effacer le journal** : réinitialise l’historique et inscrit une trace *Journal effacé*.
- Le tout dernier évènement est automatiquement répliqué sur l’entité capteur **Journal** dans Home Assistant.

---

## 5. Onglet Médias

Placé juste après l’onglet **Journal**, l’onglet **Médias** recense exclusivement les captures vidéo et instantanés **Sentinelle** (noms de fichiers commençant par `sentinelle_`) stockés dans le dossier local configuré (*Paramètres → Stockage*). Tout autre fichier éventuellement présent dans le dossier est ignoré (non listé, non servi et non supprimable).
- **Classement & filtres** : tri automatique par **date décroissante** avec filtres **Tous**, **Vidéos** et **Instantanés** (et compteurs associés).
- **Métadonnées affichées** : **Nom d’enregistrement**, **Date d’enregistrement** et **Taille** du fichier.
- **Lecteur intégré** : cliquer sur le nom d’un enregistrement ouvre directement le lecteur vidéo ou la visionneuse d’image dans la page (chargement sécurisé authentifié réservé aux administrateurs Home Assistant via `/api/sentinelle/media/<fichier>`).
- **Suppression & erreurs** : chaque ligne dispose d’un bouton de suppression effaçant définitivement le fichier local et journalisant l’opération (commande WebSocket `sentinelle/delete_media` utilisant le paramètre `filename`, distinct de l’`id` réservé par Home Assistant). En cas de refus ou d’échec lors du chargement ou de la suppression, le message d’erreur exact retourné par Home Assistant (`callWS`) est affiché directement dans l’interface.

---

## 6. Paramètres → Modes d’armement

![Paramètres des modes d’armement Sentinelle (données fictives)](docs/screenshots/settings-modes.jpg)

Sentinelle gère 3 modes d’armement distincts : **Présent** (`armed_home`), **Absent** (`armed_away`) et **Nuit** (`armed_night`).

| Paramètre | Conséquence concrète |
| :--- | :--- |
| **Délai de sortie (s)** | Temps laissé avant activation complète après demande d’armement (0 à 120 s). Si `0`, l’armement est immédiat. Forcé à `0` en mode **Nuit** et lors d’une bascule directe entre deux modes armés. |
| **Délai d’entrée (s)** | Temps laissé après ouverture d’un capteur en mode `delayed` avant déclenchement des sirènes (0 à 120 s). Si `0` ou capteur en mode `instant`, l’alarme se déclenche immédiatement. |
| **Politique des sirènes** | Détermine quelles sirènes sonnent en cas d’intrusion dans ce mode : `all` (intérieures + extérieures), `interior_only` (intérieures seules) ou `silent` (aucune sirène — alertes push/TTS uniquement). Les alertes **24h** (technique/sabotage/Panic) forcent toujours `all`. |
| **Auto-contournement des capteurs ouverts** | Si activé pour ce mode, les capteurs déjà ouverts au moment de l’armement sont automatiquement contournés au lieu de bloquer l’armement. |
| **Règles par défaut par catégorie** | Définit le comportement (`off`, `delayed`, `instant`) par défaut de chaque catégorie pour un mode donné (modifiable via l’interface, `apply_category_rule` ou le service `set_mode_config` avec `category_defaults`). Seules les **exceptions** individuelles sont enregistrées dans `sensor_rules` : les règles existantes identiques aux défauts et celles des capteurs 24h sont nettoyées automatiquement par migration au démarrage. |

### Priorité entre règles par catégorie et règles individuelles

- **Principe de priorité** : à l’exécution, le **réglage individuel d’un capteur** (`sensor_rules`) est **toujours prioritaire** sur la règle par défaut de sa catégorie (`category_defaults`). Les capteurs **Sabotage** et **Techniques** restent toutefois figés en **Immédiat 24h/24** dans tous les cas (ni la catégorie ni une exception ne peut modifier leur comportement).
- **Comportement selon l’action effectuée lorsque les deux diffèrent** :

| Action | Effet sur le défaut de catégorie | Effet sur les exceptions individuelles |
| :--- | :--- | :--- |
| **Modifier un capteur** (*Paramètres → Capteurs*) | Inchangé | Crée ou met à jour l’exception uniquement pour ce capteur (supprimée si la valeur redevient égale au défaut). |
| **Modifier une catégorie depuis l’interface** (*Paramètres → Modes d’armement*, action `apply_category_rule`) | Mis à jour | **Efface toutes les exceptions** de cette catégorie pour ce mode : tous les capteurs de la catégorie prennent donc la nouvelle valeur. |
| **Modifier via le service `set_mode_config` (`category_defaults`)** | Mis à jour | **Conserve les exceptions** différentes du nouveau défaut ; seuls les capteurs sans exception basculent immédiatement (et les exceptions devenues identiques au nouveau défaut sont nettoyées). |

---

## 7. Paramètres → Capteurs

### Ajout et gestion des capteurs
Les capteurs sont classés en 4 catégories :
- **Ouverture (`opening`)** : portes, fenêtres, portails, volets.
- **Mouvement (`motion`)** : détecteurs PIR, présence, occupation, vibration.
- **Sabotage (`tamper`)** : autoprotection des boîtiers contre l’arrachement ou l’ouverture.
- **Technique (`technical`)** : sécurité 24h/24 avec **sous-type strict** :
  - **Détecteur de fumée (`smoke`)** : la liste déroulante filtre **uniquement** les capteurs de type fumée.
  - **Monoxyde de carbone (`no_co`)** : filtre uniquement les capteurs CO.
  - **Gaz (`gas`)** : filtre uniquement les capteurs gaz.
  - **Inondation (`flood`)** : filtre uniquement les capteurs d’humidité/fuite d’eau.

### Comportement par mode (`off` / `delayed` / `instant`)
- **`off`** : le capteur est totalement ignoré dans ce mode.
- **`delayed`** : lance la temporisation d’entrée du mode actif ; si l’alarme n’est pas désarmée avant expiration, elle se déclenche.
- **`instant`** : déclenche immédiatement l’alarme sans temporisation d’entrée.
- **Particularité des capteurs de Sabotage et Techniques** : ils sont **figés en « Actif 24h/24 · Déclenchement immédiat »** (aucun sélecteur par mode ni contournement), quel que soit l’état de l’alarme (même désarmée). Toute tentative de modification des règles de mode est également refusée côté serveur. (La clé de traduction `states.disarmed` affiche désormais bien « Désarmé » dans les 6 langues.)

### Claviers physiques déportés
| Paramètre | Conséquence concrète |
| :--- | :--- |
| **Claviers Physiques (ON/OFF)** | Active ou désactive la synchronisation avec des claviers matériels ou panneaux d’alarme secondaires déclarés dans Home Assistant. |
| **Sélection des claviers** | Permet d’associer un ou plusieurs équipements détectés dans Home Assistant (ex. claviers Zigbee/RFID ou `alarm_control_panel.*` hors Sentinelle). |

### Batterie et force du signal des capteurs
- Sentinelle lit la valeur **réelle** directement depuis les attributs de l’entité (`battery_level`, `battery`, `signal_strength`, `rssi`, `linkquality`, `lqi`), puis depuis les capteurs frères rattachés au même appareil Home Assistant dans le registre d’entités (`sensor.*` de classe `battery` ou `signal_strength`).
- **Conséquence** : aucune valeur fictive à `100%` n’est inventée. Si un équipement (ex. capteur filaire) ne remonte pas de batterie ni de signal, ces indicateurs sont simplement masqués.
- **Mise en évidence des batteries faibles (`≤ 20 %`)** : dans *Paramètres → Capteurs* et dans la liste des capteurs de l’onglet **Équipements**, tout niveau de batterie **inférieur ou égal à 20 %** est affiché avec un badge **rouge** (`text-red-700 bg-red-50`). Le compteur global de *Paramètres → Capteurs* déduplique par appareil physique Home Assistant (`device_id`, avec repli sur `entity_id`) afin qu’un capteur combiné (ex. ouverture + sabotage) ne soit compté qu’une seule fois.
- **Détection de signal faible** : seuil automatique à `<= -85 dBm` pour les mesures négatives en dBm, ou `<= 20` pour une échelle positive (`lqi` / `%`).

### Recherche dans les menus déroulants
Toutes les listes déroulantes comportant **plus de 10 options** intègrent automatiquement un champ de recherche instantanée insensible aux accents.

---

## 8. Paramètres → Caméras & Sirènes

![Paramètres des caméras et sirènes Sentinelle (données fictives)](docs/screenshots/settings-cameras.jpg)

Cet onglet est placé immédiatement après **Capteurs**.  
**Important :** aucune caméra n’est enregistrée par défaut lors de l’installation de Sentinelle.

### Gestion des caméras
- **Création / Modification** via modale :
  - **Caméra Home Assistant** : présélectionne automatiquement les autres informations disponibles lors de la création.
  - **Zone / Pièce** : menu déroulant alimenté par les zones et pièces enregistrées dans Home Assistant (plus de saisie texte libre).
  - **Capteur de mouvement associé (optionnel)** : permet d’indiquer quel `binary_sensor` détermine l’état de mouvement affiché sur cette caméra. Lorsque ce capteur passe à actif, la caméra passe en détection de mouvement en temps réel. La liste déroulante est affichée au-dessus de la modale (`portal`) pour rester entièrement lisible et recherchable.
- **Aperçu vidéo en direct** : chaque carte caméra affiche immédiatement l’image instantanée en arrière-plan (évitant tout écran noir ou icône d’erreur), puis superpose le **flux vidéo MJPEG en direct** (`/api/camera_proxy_stream/<entity_id>?token=...`) en HTTPS ou jusqu’à 4 caméras simultanées. En cas d’échec, d’absence de réponse après 8 s ou au-delà de 4 caméras en HTTP local (protection contre la limite de 6 connexions HTTP/1.1 du navigateur), un **rafraîchissement continu à double tampon** sans scintillement prend le relais. Le bouton d’agrandissement ouvre la caméra sélectionnée en grand format avec le **flux MJPEG continu**.
- **Suppression** : directe en un clic sur l’icône corbeille (sans boîte de dialogue de confirmation).
- **Enregistrement par mode (switches On/Off)** :
  - **Présent** : active ou désactive l’enregistrement de la caméra lorsque l’alarme est en mode **Présent**.
  - **Absent** : active ou désactive l’enregistrement en mode **Absent**.
  - **Nuit** : active ou désactive l’enregistrement en mode **Nuit**.
  - Lors d’un déclenchement d’alarme, **seules les caméras activées pour le mode actif** enregistrent et affichent le badge `REC` (les alertes 24h techniques/sabotage sélectionnent les caméras ayant au moins un mode d’enregistrement actif).
- **Bouton `Tester l’enregistrement`** : disponible sur chaque carte caméra ; déclenche une capture réelle (snapshot JPEG + court extrait MP4 de 5 s) et l’envoie vers **toutes les destinations activées** dans *Paramètres → Stockage* (**Local**, **WebDAV / Nextcloud**, **FTP** et/ou **Samba**), avec affichage immédiat du résultat et inscription dans le journal. Si aucun stockage n’est activé, un message d’erreur clair est affiché.
- **Badge `REC` / `VEILLE` (Tableau de bord)** : reflète exclusivement les enregistrements lancés par **Sentinelle** (alarme déclenchée et caméra autorisée pour le mode actif), indépendamment de l’état natif d’enregistrement continu de la caméra dans Home Assistant.

### Gestion des sirènes
- **Création / Modification** via modale : nom, entité Home Assistant (`siren.*` ou `switch.*`), emplacement (**Intérieure** ou **Extérieure**) et **durée de sonnerie (en secondes)**.
- **Conséquence de l’emplacement** : détermine si la sirène est déclenchée selon la politique sirène du mode (`all` vs `interior_only` vs `silent`).
- **Interrupteur On/Off individuel** : chaque sirène dispose d’un switch (libellé d’accessibilité *Activé / Désactivé*) permettant de la **lancer manuellement** (`ON`) puis de l’**arrêter manuellement** (`OFF`) à tout moment. Un repli automatique vers `homeassistant.turn_on` / `homeassistant.turn_off` est appliqué si le domaine dédié n’expose pas le service.
- **Arrêt automatique temporisé** : à chaque déclenchement (alarme ou test manuel), une minuterie individuelle coupe automatiquement la sirène à l’issue de la durée configurée (10 à 1800 s).
- **Suppression** : directe en un clic sur l’icône corbeille (sans confirmation).
- **Bouton Couper toutes les sirènes** : visible dès qu’une sirène est active ou que l’alarme est déclenchée, annule immédiatement toutes les minuteries et stoppe l’ensemble des sirènes.
- **Arrêt sélectif lors du désarmement** : lors d’un désarmement normal, Sentinelle n’envoie `turn_off` (et ne journalise *Sirènes arrêtées*) que si une sirène était effectivement active ou déclenchée par l’alarme, afin de ne pas saturer le journal de 60 entrées et de ne jamais couper une prise partagée restée au repos.

---

## 9. Paramètres → Diffuseurs

### Hauts-parleurs Connectés & Règles d’annonces automatiques (TTS)
- Permet d’ajouter, modifier, activer/désactiver, régler le volume ou supprimer des enceintes **Google Home** (`tts.google_translate_say` / `tts.cloud_say`) et **Alexa** (`notify.alexa_media*`).
- **Règles d’annonces automatiques** : pour chaque évènement (`arming`, `armed`, `disarmed`, `opening_disarmed`, `entry_delay`, `intrusion`, `tamper`, `technical`), vous pouvez activer/désactiver l’annonce et personnaliser le modèle de phrase avec les variables :
  - `{mode}` : libellé du mode (Présent, Absent, Nuit).
  - `{delay}` : durée de temporisation en secondes.
  - `{actor}` : nom de la personne / méthode (PIN, badge RFID, géolocalisation…).
  - `{sensor}` : nom du capteur déclencheur.
- **Conséquence importante** : ces modèles de phrases servent à la fois aux **annonces vocales sur les enceintes** et au **texte envoyé automatiquement dans le champ « Message » des scripts de notification personnalisés**.

### Notifications Mobile App
*(Les temporisations d’entrée et de sortie ne sont plus dupliquées dans cet onglet : elles se règlent directement par mode dans **Paramètres → Modes d’armement**.)*
- **Interrupteur général `notify.mobile_app`** : active ou coupe globalement les notifications push mobiles (hors alertes forcées critiques comme le code sous contrainte ou le test).
- **Choix du mode de notification push mobile** :

#### Option A — Notification par défaut
- Sélectionnez un ou plusieurs périphériques Home Assistant de l’intégration **Application mobile** (`notify.mobile_app_*`) ou ajoutez un service manuellement.
- **Conséquence** : envoie une notification push standard (`title` et `message`) vers chaque appareil sélectionné, **sans paramètres personnalisés supplémentaires**.

#### Option B — Script personnalisé de notification
- Sélectionnez n’importe quel script Home Assistant (`script.*`) dans la liste déroulante avec recherche.
- **Si le script n’attend aucun paramètre visible** : la sélection est enregistrée directement, **aucune modale ne s’ouvre**.
- **Si le script attend des paramètres d’entrée visibles** : une modale s’ouvre automatiquement pour les renseigner (vous pouvez la rouvrir ensuite via *Configurer les paramètres*).
  - **Champs « Message » / « Message d’alerte »** : ils sont **volontairement masqués** dans la modale et **automatiquement remplis** à chaque évènement par le texte généré depuis les **règles d’annonces automatiques** du même onglet (ou la raison de l’alerte si aucune règle spécifique ne s’applique).
  - **Champs « Enceinte »** : présentés automatiquement sous forme de **menu déroulant** proposant les enceintes configurées dans **Hauts-parleurs Connectés** (`nom (entity_id)`, enregistrant l’`entity_id` réel ; si aucune enceinte n’est encore ajoutée, un message vous invite à les configurer d’abord). À l’exécution, toute ancienne valeur ne commençant pas par `media_player.` est automatiquement résolue par son nom affiché ou son `entity_id` dans `custom_speakers` (avec avertissement dans les logs) ou omise si introuvable afin de laisser la valeur par défaut du script.
  - **Injection automatique & résilience des scripts** : l’identifiant est normalisé avec le préfixe `script.`, la description du script est actualisée à la demande si le cache initial est vide, et les champs reconnus (`message`, `titre`/`title`, `critique`/`critical`/`urgent`/`urgence`, ainsi que les champs de mode silencieux contenant `notification_uniquement`, `notif_only`, `notification_seule`, `notification_only`, `notif_seule`, `silencieux` ou `silent`) sont renseignés automatiquement (avec secours sur les clés correspondantes des paramètres configurés). En cas d’échec d’un script, Sentinelle bascule vers les services `notify.*` configurés.
- **Bouton « Envoyer notification test »** : exécute immédiatement la méthode active (notification par défaut ou script personnalisé avec `notification_uniquement=True`) en mode bloquant afin de valider réellement la configuration, et affiche le message exact de confirmation ou d’erreur retourné par Home Assistant (sans masquer les échecs ni les cibles manquantes).

### Canal d’alerte sous contrainte
- Permet de configurer si la désactivation silencieuse sous contrainte envoie une alerte Push critique et/ou une note/canal secondaire.

---

## 10. Paramètres → Stockage

Cet onglet permet de définir où sont enregistrés les flux vidéo et captures d’écran des caméras lors d’un déclenchement de l’alarme. **Plusieurs destinations peuvent être activées simultanément** : chaque fichier généré est alors enregistré/transféré vers l’ensemble des emplacements actifs.

### Mise en page compacte et extensible
- Les fournisseurs sont présentés sous forme de **lignes accordéon compactes, toutes réduites par défaut**, avec un résumé sur une ligne (dossier ou hôte), un badge d’état (*Actif* / *Inactif*), un interrupteur **ON/OFF** et un bouton de déploiement.
- L’en-tête affiche le compteur global (`X/4 actifs`) et un bouton **Enregistrer** unique.
- L’interface repose sur un registre déclaratif (`StorageProviderDefinition`) permettant d’ajouter ultérieurement d’autres destinations (ex. S3, SFTP, Google Drive, NFS) en ajoutant une seule entrée sans réécrire la mise en page.

### Options disponibles

| Destination | Paramètres | Conséquence concrète |
| :--- | :--- | :--- |
| **Local** | Switch **ON/OFF**, **Dossier local Home Assistant** et **quotas de protection** (`Max fichiers` : 20–5000, défaut 200 ; `Max stockage` : 50–51200 Mo, défaut 1024 Mo ; `Durée max` : 1–120 min, défaut 10 min). | Enregistre directement les vidéos et captures dans le dossier choisi sur la machine Home Assistant via des tâches d’arrière-plan non bloquantes (`async_add_executor_job`). Applique automatiquement une purge FIFO des fichiers les plus anciens dès que le quota est dépassé. |
| **WebDAV (Nextcloud)** | Switch **ON/OFF**, **URL du serveur**, **Identifiant**, **Mot de passe** (masqué), **Dossier distant**, case **Vérifier SSL** (activée par défaut), bouton **Tester la connexion**. | Compatible **Nextcloud** et serveurs WebDAV standards : si vous saisissez l’URL racine Nextcloud, Sentinelle teste automatiquement `/remote.php/dav/files/<identifiant>/` puis `/remote.php/webdav/`, suit les redirections sur le même hôte (sans fuite d’identifiants ni perte de méthode), envoie `Content-Length: 0` sur `PROPFIND`/`MKCOL` (évite l’erreur HTTP `411` derrière Nginx/Traefik), rejette les pages de connexion HTML retournées en HTTP `200`, crée les sous-dossiers manquants et transfère les fichiers en streaming par `PUT`. Si la **2FA** est active sur Nextcloud, utilisez un **mot de passe d’application**. |
| **FTP** | Switch **ON/OFF**, **Hôte / URL**, **Port** (par défaut `21`), **Identifiant**, **Mot de passe** (masqué), **Répertoire distant**, bouton **Tester la connexion**. | Ouvre une session FTP réelle pour valider la connexion/authentification/accès au répertoire, puis transfère chaque enregistrement dès sa création. |
| **Samba (SMB/CIFS)** | Switch **ON/OFF**, **Serveur / IP**, **Port** (par défaut `445`), **Nom du partage**, **Répertoire distant** (défaut `/sentinelle`), **Domaine / Workgroup** (optionnel), **Identifiant**, **Mot de passe** (masqué), bouton **Tester la connexion**. | Utilise la bibliothèque pure Python **`smbprotocol>=1.14.0`** (déclarée dans `manifest.json`, protocole SMB2/3 sans nécessiter de montage système privilégié dans Home Assistant, avec repli automatique sur `smbclient` via fichier d’identifiants temporaire `0600` sans shell). Valide l’accès et la présence du dossier lors du test, crée les sous-dossiers distants si nécessaire et transfère chaque enregistrement par blocs. |

### Comportement en cas de déclenchement de l’alarme
- Dès que l’alarme passe à l’état **`triggered`**, Sentinelle démarre une boucle d’enregistrement pour les **caméras autorisées dans le mode actif** (segments vidéo de 30 s + captures horodatées), dans la limite de la **durée maximale configurée** (`Durée max`). L’appel `camera.record` n’est **pas bloqué** par l’état Home Assistant `recording` afin de rester pleinement compatible avec les caméras **Frigate / NVR** qui enregistrent en continu ; l’enchaînement séquentiel (`blocking=True` borné par un délai de sécurité, avec reprise différée en cas d’erreur `already recording` externe) empêche tout chevauchement entre deux segments Sentinelle.
- L’enregistrement s’arrête automatiquement au **désarmement complet** de l’alarme ou à l’expiration de la durée maximale par déclenchement, et purge automatiquement les plus anciens enregistrements locaux (FIFO) si les quotas de nombre ou d’espace sont atteints.
- Les fichiers générés sont **copiés vers toutes les destinations activées** (Local, WebDAV, FTP et/ou Samba). Si un envoi distant échoue, l’erreur est journalisée sans interrompre l’enregistrement ni les autres destinations.
- **Interdiction de `/config/www`** : ce répertoire étant exposé publiquement sans authentification par Home Assistant (`/local/`), il est exclu des dossiers proposés. Tout chemin égal ou situé sous `/config/www` (y compris après normalisation `os.path.normpath`) est automatiquement remplacé par `/media/sentinelle` avec journalisation d’un évènement `warning` (au chargement de la configuration comme à l’enregistrement). De plus, à chaque démarrage et quel que soit le dossier local enregistré, Sentinelle inspecte `/config/www/media`, `/config/www/sentinelle` et `/config/www` (ainsi que tout ancien chemin interdit configuré) et déplace automatiquement les fichiers `sentinelle_*` vers le dossier valide via l’exécuteur (`shutil.move`, sans écraser un fichier existant), avec journalisation d’un évènement *N fichiers déplacés hors d’un dossier public*. La capture de secours utilise également `/media/sentinelle/sentinelle_<cam>.jpg`.
- **Sécurité des identifiants & chemins distants** : les mots de passe WebDAV, FTP et Samba ne sont jamais renvoyés en clair vers le navigateur ; laisser le champ vide ou inchangé conserve le mot de passe déjà enregistré. Les chemins distants refusent toute traversée (`..`) ainsi que les caractères de contrôle ou séparateurs dangereux, et la vérification du certificat SSL WebDAV reste activée par défaut.

---

## 11. Paramètres → Utilisateurs

### Codes PIN utilisateurs (résidents / administrateurs)
- **Initialisation sécurisée** : le code par défaut `1234` est supprimé et les champs PIN/contrainte en clair ont été retirés de l’assistant d’options (toute ancienne valeur d’option est ignorée et n’écrase jamais les codes de l’interface). S’il n’existe aucun utilisateur PIN au démarrage, Sentinelle génère un code administrateur aléatoire de **6 chiffres** (via `secrets`) et l’affiche **une seule fois** dans une `persistent_notification`. Si un utilisateur actif utilise encore `1234`, une notification d’avertissement est créée.
- **Ajout & Modification** : nom, code PIN (4 à 8 chiffres), rôle (**Admin**, **Résident**, **Invité**). Chaque ligne dispose désormais d’un bouton **Modifier** (icône crayon) ouvrant une modale permettant de modifier le nom, le rôle et le code PIN. Unicité globale : un même code ne peut pas être utilisé à la fois par un utilisateur, un invité ou le code sous contrainte.
- **Stockage, masquage & révélation en modification** : tous les codes (utilisateurs, invités et contrainte) sont stockés hachés en **PBKDF2-HMAC-SHA256** (`pbkdf2$iter$sel$hash`, sel aléatoire, 20 000 itérations) et comparés via `hmac.compare_digest`. Les codes restent toujours masqués (`******`) dans les listes et ne sont jamais renvoyés aux utilisateurs non administrateurs. Côté administrateur, une copie chiffrée localement permet de pré-remplir le code existant **masqué par défaut** dans la modale de modification (utilisateur ou invité) tout en permettant de le **révéler** via le bouton œil (pour les anciens codes antérieurs à la v1.4.10 uniquement hachés, laisser le champ vide conserve le code actuel jusqu’à sa prochaine mise à jour).
- **Protection du dernier accès** : il est impossible de supprimer ou de désactiver le dernier PIN actif.
- **Suspendre / Activer** : désactive temporairement un code sans le supprimer.
- **Supprimer** : révoque définitivement l’accès.

### Gestion des invités temporaires
Accessible via le bouton d’ajout ou le bouton modifier (icône crayon) ouvrant une modale dédiée :

| Champ | Rôle et conséquence |
| :--- | :--- |
| **Nom** | Identifie l’invité dans le journal (ex. *Invité Marie (Aide ménagère)*). |
| **Code PIN** | Code d’armement/désarmement propre à cet invité (toujours affiché `******` dans la liste ; lors de la modification, pré-rempli **masqué par défaut** avec bouton œil pour le révéler ou le modifier). |
| **Catégorie** | *Ami*, *Aide ménagère*, *Baby sitter*, *Travaux* ou *Famille* (affichée dans le journal et les alertes). |
| **Détruire après le 1er désarmement** | Si coché, le code est **immédiatement supprimé** de la centrale juste après son premier désarmement valide. |
| **Valide du / au** | Calendriers de début et de fin (`jj/mm/aaaa`). Dès que la date de fin est dépassée, le code est **supprimé automatiquement**. |
| **Plage horaire autorisée** | Si les deux heures sont vides, le code est valide **24h/24**. Sinon, il n’est accepté que dans la tranche horaire (gère aussi les plages de nuit traversant minuit). |
| **Jours de la semaine** | Jours autorisés (Lun → Dim). |

- **Conséquence d’une tentative hors période** : la recherche s’effectue avant la purge automatique des codes expirés (en heure locale Home Assistant) afin qu’un code expiré le jour même déclenche bien l’alerte. L’action est **refusée**, un évènement `warning` est inscrit au journal et une **notification mobile forcée** est immédiatement envoyée en priorité aux **destinataires d’alerte invités** configurés dans cet onglet (même lorsque le mode script personnalisé est actif, avec repli sur le script si aucun service `notify.*` n’aboutit).

### Badges & Tags RFID / NFC
- Enrôlement par identifiant **UID** (lecteur ESPHome PN532, Zigbee, NFC mobile), libellé, porteur et **mode cible par défaut** (**Présent**, **Absent** ou **Nuit**, modifiable à tout moment).
- Un badge suspendu est immédiatement refusé au scan ; un badge actif arme le mode cible configuré si la centrale est désarmée, ou désarme si elle est armée.

### Code de désactivation sous contrainte
- Code distinct des codes utilisateurs (4 à 8 chiffres).
- **Conséquence à la saisie** : la centrale affiche et adopte l’état **Désarmé**, coupe les sirènes et **n’émet aucune annonce vocale**, mais enregistre une alerte `critical` et envoie une **notification push critique forcée** (priorité Android `high`/`alarm_stream`, `interruption-level: critical` sur iOS et `critical: true` + `notification_uniquement: true` sur script personnalisé, même si l’interrupteur Push global est désactivé).

---

## 12. Paramètres → Zones & Personnes

- **Zone domicile de référence (géolocalisation)** : sélection de l’entité `zone.*` Home Assistant utilisée pour calculer la distance des personnes.
- **Zones d’alarme personnalisées (multi-zones)** : créez, renommez et supprimez librement vos propres zones d’alarme (ex. *Maison*, *Garage*, *Jardin*), **indépendantes des zones Home Assistant**.
  - Chaque capteur peut être assigné à une zone depuis *Paramètres → Capteurs* (et à l’ajout d’un capteur).
  - Chaque zone possède son propre état d’armement (`zone_states`) **et sa propre entité `alarm_control_panel` Home Assistant** (synchronisée automatiquement à la création, au renommage et à la suppression).
  - **Annonces TTS & notifications push par zone** : l’armement (immédiat ou après temporisation de sortie) et le désarmement d’une zone secondaire diffusent les mêmes annonces vocales TTS (`arming`, `armed`, `disarmed`) et notifications push mobiles que l’alarme **Globale**, en précisant explicitement le nom de la zone concernée (hors code sous contrainte, qui reste silencieux avec alerte critique).
  - Dans l’éditeur visuel de la carte Lovelace `custom:sentinelle-card` (et dans l’aperçu YAML de l’application compagnon), un sélecteur **Entité / Zone** permet de choisir librement l’entité **Globale** ou n’importe quelle zone afin de créer autant de cartes que de zones (ex. 2 zones → 3 cartes : Globale, Zone 1, Zone 2). L’éditeur conserve son DOM entre deux mises à jour Home Assistant afin que les menus déroulants restent ouverts pendant la sélection.
  - Si un capteur déclenche la zone *Garage*, la zone *Garage* passe en alarme **sans impacter la zone *Maison***, et l’alarme **Globale** passe en `triggered` en affichant explicitement la **zone d’origine**.
- **Personnes** : sélection des entités `person.*` prises en compte par les logiques d’armement, de désarmement et d’alerte de sortie de zone.
  - **Boutons de simulation intelligents, persistance & diagnostic en direct** : l’état affiché (*Présent* / *Absent*) et l’activation des boutons reposent sur la même règle de distance que le moteur de géolocalisation (ex. une personne hors `zone.home` mais à moins de `250 m` reste considérée *Présente*). Une simulation explicite (**Simuler Absent** / **Simuler Présent**) reste active tant que vous ne cliquez pas sur le bouton opposé ou sur **État réel** (`clear_person_simulation`), sans jamais modifier l’entité `person.*` réelle dans Home Assistant.
  - **Bandeau de diagnostic & retour immédiat** : un bandeau indique en permanence l’état actuel de l’alarme, si l’armement automatique est actif (avec le seuil configuré) et le nombre de personnes absentes. Après chaque clic de simulation, un message affiche le résultat exact : armement lancé, personnes encore présentes, alarme déjà armée (hors `Désarmé`), option désactivée, aucune personne suivie, ou capteur ouvert/indisponible bloquant (également journalisé et envoyé par notification push).

---

## 13. Paramètres → Logiques

### Comportements & détections
| Option | Conséquence concrète |
| :--- | :--- |
| **Confirmation d’intrusion (ON/OFF)** | Évite les fausses alarmes : en mode armé, un premier capteur déclenché arme un compte à rebours sans faire sonner l’alarme. Celle-ci ne se déclenche que si **au moins 2 capteurs distincts** sont activés dans le délai configuré. *(Ne s’applique pas aux alertes 24h techniques/sabotage.)* |
| **Délai de confirmation (s)** | Fenêtre de temps (en secondes) pendant laquelle le second capteur doit se déclencher pour confirmer l’intrusion. |
| **Contournement des capteurs ouverts** | Autorise l’armement global même si un capteur d’ouverture ou de mouvement est actuellement ouvert (les capteurs ouverts sont alors contournés). |
| **Désactivation après déclenchement (`disarm_after_trigger`, ON/OFF)** | Par défaut **désactivé**. Lorsque ce switch est activé et que l’alarme est déclenchée (`triggered`), dès que le temps de fonctionnement de la **dernière sirène active** est écoulé, Sentinelle **désarme automatiquement uniquement les zones déclenchées** (les autres zones armées, par exemple *Maison* pendant un déclenchement au *Garage*, restent armées ; un déclenchement global sans zone désarme toute la centrale). En politique **silencieuse** (`silent`) ou si aucune sirène n’est configurée, un minuteur de secours (durée maximale configurée des sirènes, ou `180 s` par défaut) assure également ce désarmement automatique ; si l’option est désactivée, une alerte silencieuse reste en état `triggered` jusqu’au désarmement manuel. |

### Géolocalisation
| Option | Conséquence concrète |
| :--- | :--- |
| **Armement Automatique Géolocalisé** | Dès que **toutes** les personnes suivies ont quitté la zone domicile au-delà de la distance configurée, **arme ou bascule systématiquement l’alarme en mode Absent (`armed_away`)**, quel que soit son état précédent (`disarmed`, `armed_home`, `armed_night` ou `arming` vers un autre mode ; bascule immédiate sans délai de sortie si déjà armée dans un autre mode). **Aucune annonce vocale n’est diffusée** lors de cet armement. **Garde-fou de sécurité** : si une alarme est déjà déclenchée (`triggered`) ou qu’une temporisation d’entrée (`pending`) est en cours, elle n’est jamais interrompue. |
| **Distance pour rappel (m)** | Seuil de distance autour du domicile (en mètres) utilisé pour considérer une personne comme éloignée. |
| **Désarmement Automatique Géolocalisé** | Désarme automatiquement l’alarme lorsqu’une personne suivie revient dans la zone domicile, **uniquement si l’alarme est armée en mode Absent (`armed_away`)**. Si l’alarme a été armée en mode **Présent** ou **Nuit** par un utilisateur, elle **ne sera pas désarmée** automatiquement. **Règle de sécurité de 5 minutes** : si l’alarme a été désarmée par géolocalisation et qu’aucune action manuelle n’est effectuée dans les **5 minutes** de présence dans la zone, elle se **réarme automatiquement en mode Présent**. |
| **Notification de sortie (alarme désarmée)** | Si activé, envoie une notification mobile lorsqu’une personne suivie quitte la zone alors que l’alarme est encore **désarmée** (rappel d’oubli d’armement). |

### Planification
- Cadre permettant d’ajouter, supprimer et activer (**ON/OFF**) **une ou plusieurs plages horaires pour chaque mode** (**Présent**, **Absent**, **Nuit**) :
  - Exemple typique : une première planification **Nuit** du lundi au vendredi (`23:00` → `06:00`) et une seconde le samedi et dimanche (`00:00` → `08:00`).
  - **Heure d’armement automatique**.
  - **Heure de désarmement automatique**.
  - **Jours actifs** (Lun → Dim).
- **Conséquence** : le moteur d’exécution vérifie les règles actives chaque minute (avec déduplication quotidienne) selon trois garde-fous :
  - **Plages de nuit traversant minuit** (`heure de désarmement < heure d’armement`) : les jours sélectionnés s’appliquent au **jour d’armement** ; ainsi une plage Lun–Ven `23:00 → 06:30` armée vendredi soir se désarme automatiquement samedi matin à `06:30`.
  - **Priorité des modes (`Désarmé < Présent < Nuit < Absent`)** : une planification n’arme jamais un mode moins protecteur que l’état actif (ex. une plage **Présent** à `22:00` ne rétrograde pas une maison armée en **Absent**) et n’interrompt pas un délai en cours (`arming` / `pending`) ni une alarme déclenchée.
  - **Échec sur capteur ouvert** : si l’armement planifié est bloqué par un détecteur ouvert (sans auto-contournement), l’incident est immédiatement journalisé (*Échec armement planifié*) et envoyé en notification push mobile.
  - Le désarmement planifié n’agit que lorsque l’alarme est effectivement armée dans le mode de la règle, sous l’acteur *Planification*.

### Actions automatiques
Intégré dans le même cadre que la **Planification**, ce panneau permet d’exécuter automatiquement **une ou plusieurs automatisations (`automation.*`) ou scripts (`script.*`) Home Assistant** selon des règles précises :
- **Évènement** : *Alarme activée* (`armed`), *Alarme désactivée* (`disarmed`), *Alarme déclenchée* (`triggered`), *Alarme n’est plus déclenchée* (`trigger_cleared`, au désarmement après alerte ou à la fin du temps de déclenchement des sirènes), *Armement impossible* (`arm_failed`), *Délai de sortie activé* (`exit_delay`) ou *Délai d’entrée activé* (`entry_delay`).
- **Zones** : *Toutes les zones*, *Global* et/ou une ou plusieurs zones d’alarme personnalisées.
- **Modes** : *Tous les modes* et/ou *Absence* (`armed_away`), *Présence* (`armed_home`), *Nuit* (`armed_night`).
- **Contrôles par action** : badges de filtrage (évènement, zones, modes, type), interrupteur **ON/OFF**, bouton **Tester** (exécution immédiate avec retour d’état inline) et bouton **Supprimer**.
- **Exécution sécurisée & non bloquante** : les automatisations sont appelées via `automation.trigger` (`skip_condition: true`) et les scripts via `script.turn_on` sans bloquer les sirènes, caméras ni notifications push. Seuls les identifiants `automation.*` et `script.*` valides sont acceptés, et chaque exécution ou échec est journalisé.

---

## 14. Paramètres → Interface

- Sélection de la langue d’affichage du tableau de bord et des menus parmi :
  - Français (`fr`), English (`en`), Italiano (`it`), Español (`es`), 中文 (`zh-Hans`), 日本語 (`ja`).
- Le changement s’applique immédiatement et est persisté dans la configuration de l’intégration.

---

## 15. Comportements de sécurité transversaux

- **Persistance locale** : toute la configuration (capteurs, caméras, sirènes, enceintes, règles TTS, mode push/script personnalisé, stockage Local/WebDAV/FTP/Samba, utilisateurs, invités, zones, logiques, planifications, actions sur déclenchement, état du panneau latéral, langue) est enregistrée de façon persistante dans `.storage/sentinelle.state` sur Home Assistant.
- **Écoute temps réel & revérification post-temporisation** : tous les capteurs surveillés et capteurs de mouvement liés aux caméras sont écoutés en direct via `async_track_state_change_event`. À la fin de la temporisation de sortie, Sentinelle revérifie tous les capteurs actifs non contournés : une porte restée ouverte déclenche l’entrée ou l’intrusion, et tout capteur devenu indisponible (`unavailable`/`unknown`) génère immédiatement un évènement dans le journal.
- **Alertes et notifications groupées des capteurs hors ligne** : afin d’éviter une avalanche d’entrées dans le journal et de notifications lors d’une coupure ou d’une micro-coupure réseau, aucun évènement ni push n’est émis immédiatement au passage `unavailable` / `unknown` (ni pendant le démarrage de Home Assistant et la période de grâce de **90 s**). Chaque capteur dispose de son propre délai de **60 secondes** (`last_changed`) ; s’il revient en ligne avant 60 s, aucune alerte ni notification n’est émise, mais une ligne `info` (`Micro-coupure capteur`) est consignée dans le **journal de diagnostic** afin de repérer des coupures répétées ou un brouillage intermittent. Les capteurs encore indisponibles après leurs 60 s sont regroupés en **une seule alerte groupée par intégration** (ex. `mqtt`, `zha`, `zwave_js`). Un capteur resté durablement hors ligne est toujours journalisé (y compris si la centrale est désarmée, car cela peut traduire un brouillage), et la détection de perte massive (**8 capteurs** par défaut) déclenche une alerte critique unique. En **multi-zones**, la sévérité dans le journal (`critical` / `warning`) et le drapeau `critical=True` de la notification push sont évalués à partir de l’état et du mode de la **zone du capteur** (repli sur l’état global uniquement si le capteur n’est rattaché à aucune zone ; les capteurs techniques et de sabotage restent toujours critiques, et un vrai sabotage à l’état « détecté » déclenche toujours immédiatement, y compris pendant le démarrage).
- **Réinitialisation automatique des contournements** : la liste des capteurs contournés (`bypassed_sensors`) est systématiquement vidée à chaque désarmement afin qu’un contournement manuel ou automatique ne reste jamais ignoré sur le cycle suivant.
- **Notifications push critiques réelles & fiabilité** : les alertes marquées critiques (intrusion, sabotage, technique, contrainte, verrouillage PIN, capteur critique indisponible) embarquent les attributs haute priorité Android (`ttl: 0`, `priority: high`, `importance: high`, `channel: alarm_stream`) et iOS (`interruption-level: critical`, volume `1.0`), ainsi que `critical: true` pour les scripts personnalisés. La découverte des scripts est rafraîchie au démarrage et automatiquement réessayée si le cache des paramètres est vide ; les échecs d’appel `notify.*` / `script.*` sont journalisés avec bascule de secours entre les deux modes. Le serveur compagnon respecte également le commutateur push global (hors alertes forcées).
- **Stockage & médias sécurisés** : `/config/www` est interdit (redirigé vers `/media/sentinelle` avec avertissement), et seuls les fichiers préfixés `sentinelle_` sont exposés, servis ou supprimables. L’exploration des dossiers locaux (`/media`, `/share`, etc.) et la gestion des fichiers média sont déportées dans l’exécuteur asynchrone de Home Assistant (`async_add_executor_job`) pour éviter tout blocage de la boucle d’évènements.
- **Sécurité des secrets & saisie** : tous les codes PIN (utilisateurs, invités, contrainte) sont hachés en PBKDF2-HMAC-SHA256 et aucun code ni mot de passe (WebDAV, FTP, Samba) n’est renvoyé en clair vers le navigateur après enregistrement. Tous les champs de type mot de passe/code disposent d’un bouton œil **afficher / masquer** pendant la saisie.
- **Ergonomie des paramètres** : tous les onglets de **Paramètres** partagent un en-tête global unifié présentant le titre et le rôle de l’onglet, ainsi que des bandeaux de section distincts pour faciliter la lecture.
- **Choix de conception assumés** : le transfert **FTP** fonctionne sans chiffrement (privilégiez **WebDAV en HTTPS** hors d’un réseau local de confiance). Pour les reprises après redémarrage de Home Assistant ou Zigbee2MQTT, un **délai de grâce de 90 s au démarrage** ainsi qu’une **détection de reprise de masse par capteur** (chaque capteur est marqué *perte de masse* si au moins 3 autres capteurs sont passés hors ligne dans les ±30 s autour de sa perte, puis son retour en moins de 5 minutes est traité comme une reprise de masse) diffèrent les transitions `None`/`unavailable`/`unknown` → ouvert vers une vérification groupée après 120 s (un seul push `warning`, critique uniquement en mode Absent, sans sirène). Un capteur isolé ou coupé plus de 5 minutes déclenche normalement, et les capteurs de **sabotage** et **techniques** déclenchent toujours immédiatement.
