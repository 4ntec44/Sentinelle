# Sentinelle — Centrale d’Alarme Domotique

<p align="left">
  <img src="custom_components/sentinelle/brand/icon.png" alt="Icône Sentinelle" width="96" height="96" />
  <img src="custom_components/sentinelle/brand/logo.png" alt="Logo Sentinelle" width="96" height="96" />
</p>

[![Version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2F4ntec44%2FSentinelle%2Fmain%2Fcustom_components%2Fsentinelle%2Fmanifest.json&query=%24.version&prefix=v&label=version&color=03a9f4)](https://github.com/4ntec44/Sentinelle/releases)
[![Home Assistant](https://img.shields.io/badge/Home%20Assistant-%E2%89%A5%202026.10.0-41BDF5?logo=homeassistant&logoColor=white)](https://www.home-assistant.io/)
[![HACS](https://img.shields.io/badge/HACS-Custom-41BDF5?logo=homeassistantcommunitystore&logoColor=white)](https://github.com/hacs/integration)
[![CI](https://img.shields.io/github/actions/workflow/status/4ntec44/Sentinelle/validate.yml?label=CI%20%28HACS%20%2F%20Hassfest%20%2F%20Tests%29)](https://github.com/4ntec44/Sentinelle/actions/workflows/validate.yml)
[![IoT Class](https://img.shields.io/badge/IoT%20class-local__push-2e7d32)](https://developers.home-assistant.io/docs/creating_integration_manifest/#iot-class)
[![Licence](https://img.shields.io/github/license/4ntec44/Sentinelle)](LICENSE)
[![Dernier commit](https://img.shields.io/github/last-commit/4ntec44/Sentinelle)](https://github.com/4ntec44/Sentinelle/commits)
[![Issues](https://img.shields.io/github/issues/4ntec44/Sentinelle)](https://github.com/4ntec44/Sentinelle/issues)
[![GitHub Stars](https://img.shields.io/github/stars/4ntec44/Sentinelle?style=social)](https://github.com/4ntec44/Sentinelle)

**Version :** `1.4.37`  
**Domaine Home Assistant :** `sentinelle` · **Compatibilité :** Home Assistant `>= 2026.10.0`, HACS & installation manuelle (`local_push`)  
**Dépôt & suivi :** [`4ntec44/Sentinelle`](https://github.com/4ntec44/Sentinelle) · [Signaler un problème](https://github.com/4ntec44/Sentinelle/issues)  
**Documentation détaillée :** consultez [`documentation.md`](documentation.md) pour le guide exhaustif du paramétrage et de ses conséquences.

[![Ouvrir votre instance Home Assistant et ouvrir un dépôt dans le Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=4ntec44&repository=Sentinelle&category=integration)

## Description

**Sentinelle** est une intégration complète de centrale d’alarme domotique pour Home Assistant, pensée pour fonctionner immédiatement dès l’installation (sans assistant de paramétrage initial bloquant) tout en offrant une administration moderne des capteurs, claviers physiques, caméras, sirènes, diffuseurs TTS, notifications push mobiles (natives ou par script personnalisé), utilisateurs/invités, badges RFID, zones de géolocalisation et planifications horaires.

Elle expose une interface épurée dans Home Assistant (`alarm_control_panel.sentinelle`, plus une entité `alarm_control_panel` dédiée par zone personnalisée, bouton **Panic**, capteur **Journal**, interrupteur **Panneau Latéral**), un panneau latéral JavaScript natif ainsi que la carte Lovelace `custom:sentinelle-card` (avec sélecteur d’entité / zone).

---

## Aperçu de l’interface

> *Illustrations réalisées avec des données entièrement fictives (aucune donnée personnelle).*

### Tableau de bord
![Tableau de bord Sentinelle (données fictives)](docs/screenshots/dashboard.jpg)

### Cartes Lovelace (`custom:sentinelle-card` & compacte)
![Cartes Lovelace Sentinelle avec clavier PIN physique et touche Entrée (données fictives)](docs/screenshots/lovelace-cards.jpg)

### Paramètres — Modes d’armement & Temporisations
![Paramètres des modes d’armement Sentinelle (données fictives)](docs/screenshots/settings-modes.jpg)

### Paramètres — Caméras & Sirènes
![Paramètres des caméras et sirènes Sentinelle (données fictives)](docs/screenshots/settings-cameras.jpg)

---

## Documentation des principales fonctionnalités

- **Installation simplifiée (Zero-Config) & ressources graphiques `brand/`** :
  - Ajout en un clic depuis *Paramètres → Appareils et services → Ajouter une intégration → Sentinelle*, sans formulaire bloquant préalable.
  - Dossier `custom_components/sentinelle/brand/` intégré contenant les 2 icônes et 2 logos officiels (`icon.png`, `icon@2x.png`, `logo.png`, `logo@2x.png`).
  - **Aucune caméra n’est enregistrée par défaut à l’installation** : l’ajout et la configuration se font ensuite depuis *Paramètres → Caméras & Sirènes*.
- **Administration Home Assistant épurée** :
  - **Contrôles** :
    - `Sentinelle` : état et pilotage natif de l’alarme globale (`disarmed`, `arming`, `armed_home`, `armed_away`, `armed_night`, `pending`, `triggered`), accompagnée d’une entité `alarm_control_panel` dédiée pour **chaque zone personnalisée** (ex. 2 zones → 3 entités : *Globale*, *Zone 1*, *Zone 2*), synchronisées automatiquement à l’ajout, au renommage ou à la suppression.
    - `Panic` : bouton d’urgence permettant de déclencher immédiatement l’alarme en cas d’intrusion (sirènes intérieures + extérieures, caméras, alertes push critiques et TTS).
  - **Capteurs** :
    - `Journal` : affiche le dernier évènement enregistré dans le journal (avec titre, détail, horodatage, sévérité et source en attributs).
  - **Configuration** :
    - `Panneau Latéral` : interrupteur On/Off pour afficher ou masquer le tableau de bord Sentinelle dans la barre latérale de Home Assistant (réservé aux administrateurs `require_admin=True`).
  - **Contrôle d’accès strict** : les commandes WebSocket de paramétrage, la gestion des utilisateurs/codes/badges, l’accès aux médias locaux (`/api/sentinelle/media/<fichier>`) et les services `set_sensor_mode_rule`, `set_mode_config`, `scan_rfid`, `announce_tts` et `silence_sirens` (appelés par un utilisateur) exigent le statut administrateur Home Assistant (`is_admin`). Les automatisations/scripts sans `user_id` et le service `trigger_panic` restent accessibles.
  - `silence_sirens` force un arrêt explicite (`explicit=True`) pour couper également les sirènes non suivies après un redémarrage.
  - Purge automatique des anciennes entités obsolètes (capteurs individuels, sélecteurs `unavailable`, anciens switches) lors de la mise à jour.
- **Clavier PIN & RFID optimisé** :
  - Saisie directe en 2 temps : tapez votre code PIN puis touchez directement l’icône du mode souhaité (**Présent**, **Absent**, **Nuit** ou **Désarmé**) pour exécuter l’action immédiatement.
  - Bouton **X** pour effacer rapidement une saisie erronée (remplace l’ancien bouton « Armer »).
  - Affichage minimaliste avec icônes agrandies (+56 % cumulé) séparées par mode (identiques à celles de la carte Lovelace) et sans libellés superflus.
  - Bascule directe d’un mode armé à un autre sans désarmement préalable ; en cas de code PIN invalide, les services natifs lèvent une `ServiceValidationError` (message utilisateur clair au lieu d’une erreur 500) et l’annonce vocale de désarmement indique directement le nom de l’utilisateur (sans préfixe « PIN »).
  - **Bouton Panic** pleine largeur placé juste après les touches `Efface`, `0` et `X` (avant le lecteur RFID) permettant de déclencher immédiatement l’alarme d’intrusion en un appui.
- **Modes d’armement, capteurs & claviers physiques** :
  - Modes **Présent**, **Absent** et **Nuit** avec temporisations de sortie/entrée, politique de sirènes conditionnelle et auto-contournement par mode.
  - **Batterie et signal réels** : lecture directe des attributs du capteur et des entités sœurs du même appareil Home Assistant (aucune valeur fictive à `100%` lorsqu’un capteur ne remonte pas de batterie ou de signal), avec mise en évidence en **rouge** des batteries **≤ 20 %** dans *Paramètres → Capteurs* et dans l’onglet **Équipements** (compteur dédupliqué par appareil physique `device_id` afin de ne pas compter deux fois un capteur ouverture + sabotage).
  - **Tableau de bord ergonomique** :
    - Sur **mobile** dans Home Assistant, le bouton **menu « burger »** reste affiché à gauche du titre **Sentinelle** afin d’ouvrir la barre latérale et de changer de tableau de bord à tout moment (via `hass-toggle-menu`).
    - Sur **mobile**, le **clavier PIN / RFID** s’affiche automatiquement en 2e position juste sous le **bloc d’état de l’alarme**.
    - Les 4 cadres capteurs cliquables (**Ouvertures**, **Mouvements**, **Sabotage 24h**, **Techniques 24h**) ainsi que les capteurs en alerte ouvrent directement *Paramètres → Capteurs* **pré-filtrés sur la catégorie correspondante**.
    - Un 5e cadre **Présence** affiche le nombre d’occupants présents au domicile (ex. `1/2`, `1 présent` / `2 présents` / `Aucun présent`) et renvoie vers *Paramètres → Zones & Personnes*.
    - Le widget **Caméras en direct** est cliquable et ouvre le flux vidéo en direct de la caméra affichée dans une **modale ajustée aux dimensions natives du flux** (flèches `<` / `>` et points de navigation indépendants).
  - Onglet **Équipements** : toutes les catégories sont **réduites par défaut** à l’ouverture avec bouton **Réduire/Développer** global, affichage du nom réel de la pièce/zone Home Assistant (résolu via les registres entité/appareil/zone) et **dernière interrogation** fiable (horodatage de scrutation ou dernier changement d’état).
  - **Capteurs de sabotage** : figés en **Actif 24h/24 · Déclenchement immédiat** (comme les capteurs techniques), sans paramétrage par mode ni contournement. (Le libellé de traduction `states.disarmed` / « Désarmé » est également corrigé.)
  - **Capteurs techniques** : filtrage strict selon le sous-type sélectionné (ex. détecteur de fumée = capteurs `smoke` uniquement).
  - **Claviers physiques déportés** : activation On/Off et sélection multi-périphériques parmi les claviers/panneaux déclarés dans Home Assistant.
  - Affichage en **pleine largeur** de la page sur l’ensemble des onglets.
  - Listes déroulantes avec **champ de recherche intégré** insensible aux accents dès qu’une liste dépasse 10 éléments.
- **Caméras & Sirènes (gestion complète CRUD)** :
  - Onglet **Caméras & Sirènes** placé juste après **Capteurs**.
  - Création, modification et suppression directe (sans fenêtre de confirmation superflue) des caméras et des sirènes.
  - Sélection de la **Zone / Pièce** depuis un menu déroulant synchronisé avec les zones/pièces Home Assistant.
  - **Flux vidéo en direct fiable** dans *Paramètres → Caméras & Sirènes* : aperçu instantané toujours affiché sous le flux, streaming **MJPEG direct** (`/api/camera_proxy_stream/<entity_id>?token=…`) en HTTPS ou jusqu’à 4 caméras simultanées, rafraîchissement continu sans scintillement en repli (notamment en HTTP local au-delà de 4 caméras pour ne pas saturer les connexions du navigateur) et **bouton d’agrandissement plein écran** ouvrant le flux MJPEG continu dans une fenêtre dédiée.
  - Association d’un **capteur de mouvement dédié** à chaque caméra pour suivre la détection de mouvement en temps réel, avec liste déroulante affichée **au-dessus de la modale** (non tronquée).
  - Interrupteurs **Rec On/Off** indépendants par mode d’alarme (**Présent**, **Absent**, **Nuit**), strictement appliqués lors des déclenchements.
  - Bouton **Tester l’enregistrement** sur chaque caméra pour capturer un snapshot et un court extrait (5 s) vers tous les stockages activés dans *Paramètres → Stockage* (**Local**, **WebDAV / Nextcloud**, **FTP**, **Samba**).
  - Badge **`REC` / `VEILLE`** du tableau de bord indiquant uniquement les enregistrements déclenchés par **Sentinelle**.
  - **Interrupteur On/Off individuel sur chaque sirène** (intérieure et extérieure) libellé *Activé / Désactivé* permettant de lancer et d’arrêter manuellement la sirène, avec **arrêt automatique** à l’expiration de la durée configurée, arrêt sélectif au désarmement (uniquement si une sirène sonnait) et repli sécurisé `homeassistant.turn_off`.
  - Bouton **Couper toutes les sirènes** affiché dès qu’une sirène est active ou que l’alarme est déclenchée.
- **Diffuseurs TTS & Notifications push mobiles flexibles** :
  - Gestion des enceintes **Google Home / Alexa** (*Hauts-parleurs Connectés*) et règles d’annonces vocales automatiques par évènement.
  - Section dédiée **Notifications Mobile App** dans *Paramètres → Diffuseurs* (sans le doublon *Temporisations*, désormais exclusivement dans *Paramètres → Modes d’armement*) :
    - **Notification par défaut** : envoi standard via les périphériques `notify.mobile_app_*` sélectionnés (sans paramètres additionnels).
    - **Script personnalisé de notification** : sélection de n’importe quel script Home Assistant dans une liste déroulante avec recherche.
      - Ouverture automatique d’une modale de configuration **uniquement si le script attend des paramètres d’entrée visibles**.
      - Les champs **Message** / **Message d’alerte** sont automatiquement masqués et alimentés dynamiquement par le texte issu des **règles d’annonces automatiques** du même onglet (avec normalisation `script.`, injection automatique des champs `titre`, `critique` et des variantes silencieuses `notification_uniquement` / `notification_seule` / `notification_only` / `notif_only` / `notif_seule` / `silencieux` / `silent`, et actualisation à la demande des descriptions si le cache de démarrage est vide).
      - Tout champ **Enceinte** propose automatiquement un menu déroulant des enceintes enregistrées dans **Hauts-parleurs Connectés** (enregistrant directement leur `entity_id`, avec résolution automatique d’éventuels anciens libellés via `custom_speakers` ou suppression du champ si introuvable afin de conserver la valeur par défaut du script).
    - **Notification de test fiable** : exécution bloquante avec délai d’attente et affichage direct du message réel de succès ou d’erreur retourné par Home Assistant (service ou script introuvable, aucune cible sélectionnée ou échec d’appel).
    - **Bascule de secours & respect du commutateur global** : bascule automatique entre script personnalisé et services `notify.*` en cas d’échec ; le serveur compagnon respecte également l’interrupteur push global (hors alertes forcées).
- **Stockage des enregistrements (Local, WebDAV / Nextcloud, FTP, Samba)** :
  - Onglet **Paramètres → Stockage** entièrement refondu en **liste compacte extensible** (lignes accordéon **réduites par défaut**, compteur global `X/4 actifs`, bouton **Enregistrer** unique) pilotée par un registre déclaratif permettant d’ajouter facilement d’autres fournisseurs par la suite (ex. S3, SFTP, Google Drive).
  - Activez indépendamment une ou plusieurs destinations :
    - **Local** : enregistrement non bloquant (`async_add_executor_job`) dans un dossier Home Assistant sécurisé (`/media/sentinelle`, `/share/sentinelle` et sous-dossiers détectés) avec **quotas et rétention configurables** (`Max fichiers`, `Max stockage Mo`, `Durée max min`, `Rétention max jours` avec `0` = illimité) et **nettoyage automatique**. Le dossier `/config/www` (exposé sans authentification via `/local/`) est **strictement interdit** : tout chemin égal ou situé sous `/config/www` est automatiquement remplacé par `/media/sentinelle` avec journalisation d’avertissement (y compris pour la capture de secours), et au démarrage les anciens fichiers `sentinelle_*` présents dans `/config/www/media`, `/config/www/sentinelle` et `/config/www` (quel que soit le dossier configuré) sont déplacés automatiquement sans écraser l’existant (évènement *N fichiers déplacés hors d’un dossier public*).
    - **WebDAV (compatible Nextcloud)** : URL du serveur (auto-détection de `/remote.php/dav/files/<user>/` et `/remote.php/webdav/` à partir de l’URL racine Nextcloud), identifiant, mot de passe (masqué, mot de passe d’application recommandé en cas de 2FA), dossier distant, option **Vérifier SSL** (activée par défaut), **quotas et rétention automatiques** identiques, suivi des redirections sur le même hôte avec `Content-Length: 0` sur `MKCOL`, rejet des pages HTML retournées en HTTP `200`, et bouton **Tester la connexion**.
    - **FTP** : hôte, port, identifiant, mot de passe (masqué), répertoire distant, **quotas et rétention automatiques** et bouton **Tester la connexion**.
    - **Samba (SMB/CIFS)** : partage réseau via `smbprotocol>=1.14.0` (pure Python SMB2/3, sans privilèges de montage dans Home Assistant, avec repli sécurisé `smbclient` si disponible) — serveur/IP, port (défaut `445`), nom du partage, répertoire distant (défaut `/sentinelle`), domaine/workgroup (optionnel), identifiant, mot de passe (masqué), **quotas et rétention automatiques** et bouton **Tester la connexion**.
  - Lors d’un déclenchement d’alarme, seules les caméras autorisées pour le mode actif enregistrent (dans la limite de la durée maximale configurée) et répliquent les vidéos et captures vers **toutes les destinations activées**.
- **Utilisateurs, Sécurité PIN, Invités temporaires & Code sous contrainte** :
  - **Aucun code par défaut `1234`** : les champs PIN/contrainte en clair ont été retirés de l’assistant d’options Home Assistant (toute ancienne valeur d’option est ignorée). S’il n’existe aucun utilisateur PIN au démarrage, un code administrateur aléatoire de 6 chiffres est généré via `secrets` et affiché **une seule fois** dans une `persistent_notification`. Un avertissement s’affiche si un utilisateur actif utilise encore `1234`.
  - **Hachage, modification & révélation sécurisée** : tous les codes (utilisateurs, invités et contrainte) sont stockés hachés en **PBKDF2-HMAC-SHA256** (`pbkdf2$iter$sel$hash`, comparaison en temps constant `hmac.compare_digest`), avec migration automatique des anciens codes en clair au démarrage. Validation stricte (4 à 8 chiffres, unicité globale) et impossibilité de supprimer ou désactiver le dernier PIN actif. Les **Codes PIN utilisateurs** sont désormais **modifiables** (nom, code PIN, rôle) via une modale dédiée, et le code PIN défini (utilisateur ou invité) est pré-rempli **masqué par défaut** dans la modale d’édition avec bouton œil pour le **révéler** côté administrateur (chiffrement local dédié).
  - **Verrouillage anti-force brute** : après **5 faux codes en 5 minutes** pour un compte utilisateur (ou le contexte partagé sans utilisateur), ou **20 échecs globaux en 5 minutes** tous utilisateurs confondus, les actions par code PIN sont verrouillées pendant **5 minutes** (**code sous contrainte compris** ; évènement `warning` à chaque échec, évènement et push `critical` au verrouillage, remise à zéro sur code valide). Les actions sans code (badge RFID, géolocalisation, planification) ne sont jamais bloquées.
  - Badges **RFID / NFC** (`tag_scanned`) avec **mode cible configurable par badge** (**Présent**, **Absent**, **Nuit**).
  - **Gestion des invités** via modale complète : nom, code PIN (révélable en édition), catégorie (*Ami*, *Aide ménagère*, *Baby sitter*, *Travaux*, *Famille*), option de **destruction après le 1er désarmement**, plage de dates via calendrier (`jj/mm/aaaa`), plage horaire optionnelle (24h/24 si vide) et jours de la semaine autorisés.
  - Purge automatique des codes invités expirés (en heure locale Home Assistant) et **notification mobile prioritaire aux destinataires configurés** si un code invité (y compris expiré le jour même) est utilisé en dehors de sa période autorisée, même lorsque le mode script personnalisé est actif.
  - **Code de désactivation sous contrainte** : désarme silencieusement tout en déclenchant une alerte **push critique réelle** (`notification_uniquement: true` sur script personnalisé, priorité Android `high`/`alarm_stream`, iOS `interruption-level: critical`).
- **Logiques avancées, Géolocalisation & Planification** :
  - **Confirmation d’intrusion, contournement & désactivation après déclenchement** : confirmation multi-capteurs avec délai configurable, contournement des capteurs ouverts (automatiquement réinitialisé au désarmement), revérification post-temporisation de sortie avec alerte critique si un capteur devient indisponible (`unavailable`), et option ON/OFF **Désactivation après déclenchement** (`disarm_after_trigger`) pour désarmer automatiquement uniquement les zones déclenchées (les autres zones restent armées ; déclenchement global désarmé entièrement ; minuteur de secours actif en politique silencieuse ou sans sirène).
  - **Armement automatique géolocalisé** : dès que toutes les personnes suivies sont absentes, **arme ou bascule systématiquement l’alarme en mode Absent (`armed_away`)**, quel que soit l’état précédent (`désarmé`, `Présent`, `Nuit` ou armement vers un autre mode), sans annonce vocale inutile. Par sécurité, une alarme **déclenchée** ou un **délai d’entrée** (`pending`) en cours n’est jamais interrompu.
  - **Désarmement automatique géolocalisé** : s’exécute **uniquement lorsque l’alarme est armée en mode Absent** (aucun désarmement si armée en mode **Présent** ou **Nuit**). Si l’alarme a été désarmée par géolocalisation, elle se **réactive automatiquement en mode Présent après 5 minutes de présence** dans la zone définie.
  - **Notification de sortie de zone** : option On/Off alertant par notification mobile lorsqu’une personne quitte la zone alors que l’alarme n’est pas armée.
  - **Zones & Personnes** : cadres **Zones** et **Personnes** avec bandeau d’état géolocalisation (état de l’alarme, armement auto `ON/OFF`, compteur d’absences), diagnostic immédiat après chaque simulation (lancement, bascule directe vers Absent, déjà armée, blocage par capteur ouvert/indisponible ou protection `pending`/`triggered`) et bouton **État réel** pour revenir au GPS Home Assistant. La simulation reste **strictement interne à Sentinelle** et persiste jusqu’à changement manuel.
  - **Règles par catégorie (exceptions uniquement)** : seules les exceptions propres à un capteur sont enregistrées dans `sensor_rules` (migration automatique au démarrage supprimant les entrées identiques aux valeurs par défaut et les règles 24h). À l’exécution, le **réglage individuel d’un capteur est prioritaire** sur la règle de catégorie (hors *Sabotage* et *Techniques*, toujours en immédiat 24h/24). Modifier une catégorie depuis *Paramètres → Modes d’armement* (`apply_category_rule`) met à jour le défaut **et efface toutes les exceptions** de cette catégorie pour ce mode ; modifier `category_defaults` via le service `set_mode_config` applique le défaut aux capteurs sans exception tout en **conservant les exceptions** différentes.
  - **Alertes capteurs hors ligne groupées & reprise de communication** : chaque capteur `unavailable` génère immédiatement un évènement dans le journal, puis **une seule notification push groupée** est envoyée après 60 s en ne conservant que les capteurs **encore indisponibles** (alerte de perte de communication Zigbee au-delà de 8 capteurs). En **multi-zones**, la criticité (journal et priorité `critical`) est évaluée selon l’état et le mode de la **zone du capteur** (avec repli sur l’état global si aucune zone n’est assignée ; les capteurs techniques et de sabotage restent toujours critiques). Un **délai de grâce de 90 s au démarrage** et une **détection de reprise de masse par capteur** (capteur marqué *perte de masse* lorsqu’au moins 3 autres capteurs passent hors ligne dans les ±30 s autour de sa perte, puis revenu en moins de 5 min) évitent les faux déclenchements d’ouverture/mouvement avec recontrôle groupé après 120 s (sans sirène ; les capteurs de sabotage et techniques déclenchent toujours immédiatement).
  - **Alarme multi-zones (zones personnalisées & entités dédiées)** : dans *Paramètres → Zones & Personnes*, créez/renommez/supprimez librement vos zones d’alarme (ex. *Maison*, *Garage*, *Jardin*, indépendantes des zones Home Assistant). Chaque zone dispose désormais de sa propre entité `alarm_control_panel` (en plus de l’entité **Globale**), sélectionnable directement dans l’éditeur visuel de la carte Lovelace `custom:sentinelle-card` (et `custom:sentinelle-compact-card`) pour créer une carte dédiée par zone (éditeur stable : les menus déroulants ne se referment plus lors des mises à jour Home Assistant). Assignez chaque capteur à une zone dans *Paramètres → Capteurs* ; armez/désarmez chaque zone indépendamment depuis le **Tableau de bord** ou sa carte dédiée (avec **authentification obligatoire par code PIN ou badge RFID**, annonces vocales TTS et notifications push mobiles identiques à l’alarme Globale en précisant la zone concernée), l’armement/désarmement **Global** et la **géolocalisation** pilotent automatiquement toutes les zones (mode **Absent** en sortie), et lorsqu’un capteur déclenche une zone, l’alarme **Globale** se déclenche en indiquant la **zone d’origine**.
  - **Planification horaire multiple & Actions automatiques (2 sections séparées)** : *Planification* permet d’ajouter, activer/désactiver et supprimer **plusieurs plages horaires par mode** (avec gestion des plages traversant minuit, priorité des modes et notification en cas d’échec sur capteur ouvert). La section dédiée *Actions automatiques* associe une automatisation (`automation.*`) ou un script (`script.*`) Home Assistant à un **évènement** (*Alarme activée*, *Alarme désactivée*, *Alarme déclenchée*, *Alarme n’est plus déclenchée*, *Armement impossible*, *Délai de sortie activé*, *Délai d’entrée activé*), filtré par **zones** (Toutes, Global ou zones personnalisées) et par **modes** (Tous, Absent, Présent, Nuit), avec interrupteur ON/OFF, bouton **Tester** et suppression.
- **Onglet Médias** (placé après **Journal**) :
  - Liste uniquement les enregistrements **Sentinelle** (fichiers préfixés `sentinelle_`) stockés dans le dossier local configuré, classés par **date décroissante**. Les autres fichiers présents dans le dossier ne sont ni listés, ni servis, ni supprimables.
  - Filtres **Tous / Vidéos / Instantanés** avec compteurs, affichage du **nom**, de la **date d’enregistrement** et de la **taille**.
  - **Lecteur intégré** directement dans la page (clic sur le nom du média, chargement authentifié dans Home Assistant) et bouton de **suppression** par média (commande WebSocket utilisant `filename`, évitant toute collision avec le champ réservé `id` de Home Assistant), avec affichage détaillé des messages d’erreur retournés en cas d’échec de chargement ou de suppression.
- **Ergonomie des paramètres & mots de passe** :
  - Bouton **afficher / masquer** sur tous les champs mot de passe et code PIN/contrainte.
  - En-têtes d’onglets uniformisés et bandeaux de titre de section distincts sur l’ensemble des onglets de **Paramètres**.
- **Interface multilingue** :
  - Prise en charge complète de 6 langues : Français (`fr`), Anglais (`en`), Espagnol (`es`), Italien (`it`), Japonais (`ja`) et Chinois simplifié (`zh-Hans`).

---

## Installation dans Home Assistant

### Via HACS (recommandé)
L’intégration `custom_components/sentinelle/` et le fichier `hacs.json` se trouvent directement à la racine du dépôt :
1. Ouvrez **HACS → Intégrations → Menu (⋮) → Dépôts personnalisés**.
2. Ajoutez l’URL de ce dépôt GitHub avec la catégorie **Intégration**.
3. Recherchez **Sentinelle**, installez l’intégration et redémarrez Home Assistant.

### Installation manuelle
1. Copiez le dossier `custom_components/sentinelle/` dans `/config/custom_components/sentinelle/` (ou téléchargez l’archive `.zip` depuis l’onglet **Home Assistant** de l’application compagnon).
2. Redémarrez Home Assistant.

### Configuration initiale
1. Allez dans **Paramètres → Appareils et services → Ajouter une intégration → Sentinelle** (installation immédiate sans formulaire préalable).
2. Ouvrez le panneau latéral **Sentinelle** (ou ajoutez la carte `custom:sentinelle-card`) pour configurer vos capteurs, caméras, sirènes, enceintes, notifications, utilisateurs et logiques.
3. Consultez [`documentation.md`](documentation.md) pour le détail complet de chaque option et de son impact.

---

## Application web compagnon (optionnelle)

Le dépôt inclut également l’interface web compagnon (`src/`, `server.ts`) permettant de configurer, simuler, exporter vos règles YAML/PDF et générer le package complet de l’intégration :

```bash
npm install
npm run dev      # Développement (port 3000)
npm run build    # Build production
npm start        # Serveur production
```
