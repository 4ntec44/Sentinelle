# Sentinelle — Centrale d’Alarme Domotique

<p align="left">
  <img src="custom_components/sentinelle/icon.png" alt="Icône Sentinelle" width="96" height="96" />
  <img src="custom_components/sentinelle/logo.png" alt="Logo Sentinelle" width="96" height="96" />
</p>

**Version :** `1.2.0`  
**Domaine Home Assistant :** `sentinelle` · **Compatibilité :** HACS & installation manuelle (`local_push`)

## Description

**Sentinelle** est une intégration complète de centrale d’alarme domotique pour Home Assistant, pensée pour fonctionner immédiatement dès l’installation (sans assistant de paramétrage initial bloquant) tout en offrant une administration fine des capteurs, caméras, sirènes, diffuseurs TTS, notifications push mobiles, zones et logiques d’intrusion avancées.

Elle expose une entité officielle `alarm_control_panel.sentinelle`, un bouton de test **Panic**, les états en temps réel de tous vos détecteurs et caméras, des services dédiés ainsi qu’une carte Lovelace et un panneau latéral JavaScript natifs.

---

## Documentation des principales fonctionnalités

- **Installation simplifiée sans paramétrage initial (Zero-Config)** :
  - Ajout en un clic depuis *Paramètres → Appareils et services → Ajouter une intégration → Sentinelle*.
  - Découverte automatique des capteurs (`binary_sensor.*`) et caméras (`camera.*`) disponibles si aucun équipement spécifique n’a encore été restreint dans les options.
- **Administration & Contrôles Home Assistant** :
  - **Contrôles** : état d’activation de l’alarme (`disarmed`, `arming`, `armed_home`, `armed_away`, `armed_night`, `pending`, `triggered`), bouton **Panic** pour tester le déclenchement immédiat, interrupteurs TTS / Push Mobile / Logiques.
  - **Capteurs** : suivi individuel de l’état de tous les détecteurs (ouverture, mouvement, sabotage 24h, technique 24h) et de l’état en direct de toutes les caméras connectées.
- **3 modes d’armement & bascule directe** :
  - Modes **Présent**, **Absent** et **Nuit** avec temporisations configurables (sortie/entrée sur Présent et Absent) et politique de sirènes conditionnelle (affichée uniquement lorsque des sirènes sont configurées).
  - Passage direct d’un mode armé à un autre depuis le clavier sans désarmement préalable, tout en conservant le désarmement disponible à tout moment.
- **Logiques avancées & Géolocalisation** :
  - **Confirmation d’intrusion** : déclenchement uniquement si au moins 2 capteurs distincts sont activés dans un délai configurable (en secondes).
  - **Contournement (Bypass)** : autorisation d’armer même si un capteur est resté ouvert.
  - **Zones & Personnes** : armement automatique géolocalisé lorsque toutes les personnes sélectionnées quittent la zone domicile (avec distance de rappel en mètres) et désarmement automatique dès qu’une personne s’approche du domicile.
- **Sécurité des accès & Code sous contrainte** :
  - Codes PIN utilisateurs masqués (`******`) dans l’interface et badges **RFID / NFC** (`tag_scanned`).
  - Code de désactivation sous contrainte : désarme l’alarme silencieusement tout en envoyant une alerte critique configurable.
- **Diffuseurs TTS, Caméras, Sirènes & Notifications Push** :
  - Gestion complète des enceintes **Google Home / Alexa**, réglage du temps de fonctionnement par sirène, activation/désactivation du **Push Mobile**, et carte Lovelace `custom:sentinelle-card` avec support multilingue (`fr`, `en`, `es`, `it`, `ja`, `zh-Hans`).

---

## Installation dans Home Assistant

### Via HACS (recommandé)
L’intégration `custom_components/sentinelle/` et le fichier `hacs.json` se trouvent directement à la racine du dépôt :
1. Ouvrez **HACS → Intégrations → Menu (⋮) → Dépôts personnalisés**.
2. Ajoutez l’URL de ce dépôt GitHub avec la catégorie **Intégration**.
3. Recherchez **Sentinelle**, installez l’intégration et redémarrez Home Assistant.

### Installation manuelle
1. Copiez le dossier `custom_components/sentinelle/` dans `/config/custom_components/sentinelle/` (ou téléchargez le package `.zip` depuis l’onglet **Home Assistant** de l’application compagnon).
2. Redémarrez Home Assistant.

### Configuration initiale
1. Allez dans **Paramètres → Appareils et services → Ajouter une intégration → Sentinelle** (installation immédiate sans formulaire préalable).
2. Ouvrez **Configurer** sur l’intégration pour ajuster vos capteurs, caméras, zones, personnes, logiques ou badges RFID, et utilisez le panneau latéral **Sentinelle** ou la carte `custom:sentinelle-card`.

---

## Application web compagnon (optionnelle)

Le dépôt inclut également l’interface web compagnon (`src/`, `server.ts`) permettant de concevoir vos règles, générer vos exports YAML/PDF et pré-injecter votre configuration dans le package de l’intégration :

```bash
npm install
npm run dev      # Développement (port 3000)
npm run build    # Build production
npm start        # Serveur production
```
