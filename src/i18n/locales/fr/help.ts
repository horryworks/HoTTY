// Help & Documentation modal. This is the most prose-heavy surface in the app,
// so most values carry inline markup and are rendered via <Trans> with indexed
// component placeholders (<0>, <1>, …). Keyboard-shortcut KEYS (e.g. "Ctrl + N")
// stay literal in the component; only their descriptions live here. Code
// identifiers, command snippets, file paths, URLs, regex, and protocol/product
// names (SSH, Telnet, WSL, GCP, IAP, gcloud) are intentionally NOT translated.
export const help = {
  title: 'Aide et documentation',

  shortcuts: {
    summary: 'Raccourcis',
    newWindow: 'Nouvelle fenêtre',
    focusNext: 'Activer le volet suivant',
    focusPrev: 'Activer le volet précédent',
    closeTab: "Fermer l'onglet actuel",
    clearOrSigint: 'Effacer la sélection / Envoyer SIGINT',
    paste: 'Coller dans le terminal (avec vérification de sécurité)',
    sendEnablePassword: "Envoyer le mot de passe enable enregistré de l’hôte",
    findInLog: 'Rechercher dans le journal ouvert (volet Visionneuse de journaux)',
    filterHosts: "Filtrer l'arborescence des hôtes (dialogue Nouvelle session)",
    closeModal: 'Fermer la fenêtre modale / boîte de dialogue',
  },

  gettingStarted: {
    summary: 'Premiers pas',
    openDialog:
      "Cliquez sur <1>+ Nouvelle session</1> à la fin de la liste des onglets et choisissez SSH ou Telnet pour ouvrir la boîte de dialogue de connexion. Vous pouvez gérer vos hôtes et dossiers dans l'arborescence des hôtes.",
    doubleClick:
      '<0>Double-clic :</0> double-cliquez sur un hôte dans l\'arborescence pour vous connecter immédiatement. Double-cliquez sur un dossier — ou cliquez sur la flèche à sa gauche — pour le replier ou le déplier ; un simple clic ne fait que le sélectionner.',
    hostFilter:
      "<0>Filtre :</0> Saisissez du texte dans le champ au-dessus de l'arborescence pour la restreindre par nom de dossier, nom d'hôte ou adresse. <1>Ctrl + F</1> place le focus dans ce champ. Entrée sélectionne la première correspondance ; Échap efface le champ. Les correspondances situées dans un dossier replié sont révélées, et effacer le filtre restaure l'état d'ouverture des dossiers.",
    supportedTypes: '<0>Types de connexion pris en charge :</0>',
    typeSsh:
      '<0>SSH</0> — Shell distant chiffré (authentification par mot de passe ou par clé)',
    typeTelnet:
      '<0>Telnet</0> — Shell distant non chiffré pour les appareils anciens',
    typeSerial:
      '<0>Série</0> — Connexion directe par port COM (routeurs, appareils embarqués, etc.)',
    typeWsl: '<0>WSL</0> — Distributions Windows Subsystem for Linux',
    typeLocal: '<0>Local</0> — Shell local (CMD ou PowerShell)',
    typeGitBash:
      '<0>Git Bash</0> — Shell de connexion interactif Git Bash (détecté automatiquement)',
    jumpbox:
      '<0>Jumpbox (hôte bastion) :</0> les connexions SSH et Telnet peuvent être routées via un jumpbox. Marquez n\'importe quel hôte SSH comme jumpbox dans l\'arborescence des hôtes, puis sélectionnez-le comme hôte « via » lors de la modification d\'un hôte cible.',
    gcpIap:
      '<0>Google Cloud IAP :</0> connectez-vous aux VM Google Compute Engine via Identity-Aware Proxy sans exposer les VM à l\'Internet public. Choisissez <1>GCP</1> dans le menu Nouvelle session pour parcourir toutes vos instances GCE de chaque projet auquel vous avez accès — regroupées par projet, avec un statut en direct (🟢 RUNNING / 🔴 arrêtée / 🟡 en transition) — puis double-cliquez sur une instance pour vous connecter. Le volet dispose aussi de boutons pour <2>démarrer</2> ou <3>arrêter</3> une instance directement, et d\'une action <4>Actualiser</4> pour réinterroger vos projets et instances. Une <5>zone de recherche</5> filtre la liste par nom de projet ou d\'instance au fur et à mesure de la saisie. La dernière liste connue est affichée <6>instantanément au lancement</6> et revalidée en arrière-plan, pour que vous n\'attendiez pas une requête complète à chaque ouverture du volet. Si vous double-cliquez sur une VM arrêtée, HoTTY demande confirmation avant de la démarrer (ou la démarre automatiquement lorsque c\'est configuré sur un hôte IAP enregistré). <7>Aucun nom d\'utilisateur SSH, mot de passe ni clé privée n\'est requis</7> — HoTTY délègue la connexion à <8>gcloud compute ssh --tunnel-through-iap</8>, qui gère le tunneling IAP, le mappage OS Login, la génération automatique de clé SSH (<9>~/.ssh/google_compute_engine</9>), l\'enregistrement de la clé et l\'authentification en votre nom. Nécessite le Google Cloud SDK et un <10>gcloud auth login</10> effectué.',
    gcpSshUser:
      '<0>Utilisateur SSH (à laisser vide en général) :</0> HoTTY détermine le compte Linux de connexion en interrogeant gcloud ; le champ <1>SSH user</1> de la boîte de dialogue GCP reste donc normalement vide. Ne le renseignez que si une VM accepte un compte différent de celui détecté — la connexion échoue alors avec <2>Permission denied (publickey)</2> et l\'erreur indique le compte essayé. Sur une machine dont la clé SSH n\'a jamais été enregistrée, HoTTY l\'inscrit désormais automatiquement dans les métadonnées de l\'instance (ou du projet) lors de la première connexion, si bien que vous n\'avez plus besoin d\'exécuter <3>gcloud compute ssh &lt;instance&gt; --tunnel-through-iap</3> à la main.',
    gcpFiltering:
      '<0>Filtrage GCP sensible aux accès :</0> le volet GCP sonde <1>iap.tunnelInstances.accessViaIAP</1> au niveau du projet et de l\'instance (via <2>gcloud projects test-iam-permissions</2>) et masque les VM pour lesquelles vous n\'avez aucune autorisation de tunnel IAP. Un bouton compteur 🔒 dans l\'en-tête du volet permet de réafficher les instances masquées ; les instances sans autorisation OS Login restent affichées mais montrent un symbole d\'avertissement 🔑 car SSH peut tout de même fonctionner via une clé de métadonnées. Lorsque la sonde IAM elle-même échoue (coupure réseau, projet supprimé), les instances restent visibles afin que les VM accessibles ne soient jamais masquées par accident.',
    updateNotifications:
      '<0>Notifications de mise à jour :</0> Au démarrage, HoTTY consulte le flux des versions GitHub et affiche une notification que vous pouvez fermer lorsqu\'une version plus récente est disponible. Les préversions sont incluses : une bêta est donc informée des bêtas plus récentes comme de la version stable qui la remplace. La notification ouvre Paramètres → Versions, où la mise à jour est appliquée.',
    versionSwitching:
      '<0>Changer de version :</0> Paramètres → Versions répertorie toutes les versions publiées avec leurs notes et installe celle que vous choisissez — vers une version plus récente ou de retour vers une plus ancienne. HoTTY télécharge lui-même l\'installateur, le compare à la somme de contrôle publiée par GitHub pour ce fichier, puis le lance au moment où HoTTY se ferme, afin que rien ne tourne pendant le remplacement des fichiers. Revenir en arrière conserve vos hôtes, thèmes et identifiants enregistrés ; les paramètres ajoutés par une version plus récente sont ignorés, pas supprimés. Une version pour laquelle GitHub n\'a publié aucune somme de contrôle est listée mais ne peut pas être installée.',
    connectionStatus:
      '<0>État de la connexion :</0> une superposition « Connexion » est affichée pendant l\'établissement du transport. Les sessions SSH et Telnet expirent après un intervalle configurable (par défaut 5 secondes) — voir <1>Paramètres → Protocoles</1>. Les échecs de connexion apparaissent sous forme de notifications que vous pouvez ignorer, avec des libellés courts et clairs — <2>Connexion refusée</2>, <3>Hôte introuvable</3>, <4>Délai de connexion dépassé (15 s)</4>, <5>Aucun algorithme kex commun avec le serveur</5>, <6>Phrase secrète incorrecte pour la clé privée</6>, etc. — au lieu du texte d\'erreur brut de la bibliothèque. Les échecs sur un saut jumpbox sont clairement étiquetés <7>Jumpbox : …</7> pour que vous sachiez quel saut a échoué.',
    sshAlgorithms:
      '<0>Algorithmes SSH :</0> activez ou désactivez les algorithmes d\'échange de clés, de chiffrement, de MAC et de clé d\'hôte proposés lors de la poignée de main SSH sous <1>Paramètres → Protocoles → Algorithmes SSH</1>. Les valeurs par défaut modernes telles que <2>curve25519-sha256</2> et <3>diffie-hellman-group14-sha256</3> sont activées d\'emblée. Les anciennes options SHA-1 (<4>diffie-hellman-group14-sha1</4>, <5>3des-cbc</5>, <6>ssh-dss</6>, etc.) restent disponibles pour les appareils plus anciens (ex. Cisco Catalyst 3650 / anciens IOS) qui ne négocient pas les algorithmes modernes. L\'activation de <7>diffie-hellman-group-exchange-sha1</7> affiche une demande de confirmation car SHA-1 est considéré comme compromis — utilisez un KEX plus robuste dès que possible.',
    algorithmsMerge:
      'Lors d\'une mise à niveau, tout algorithme nouvellement ajouté dans une version est fusionné dans votre configuration enregistrée, de sorte que vous n\'avez pas besoin d\'adhérer manuellement aux améliorations de sécurité.',
  },

  hostTree: {
    summary: "Organiser l'arborescence des hôtes",
    dragDrop:
      '<0>Glisser-déposer :</0> vous pouvez réordonner les hôtes et les dossiers en les faisant glisser dans la boîte de dialogue « Nouvelle session ».',
    exportImportPrefix: '<0>Exporter et importer :</0> utilisez les icônes',
    exportLabel: '<0>Exporter</0>',
    importLabel: '<0>Importer</0>',
    exportImportSuffix:
      'en haut à droite du panneau des hôtes pour sauvegarder ou charger vos configurations. Pour passer à un autre PC, laissez cochée l\'option d\'inclure les noms d\'utilisateur et mots de passe (le mot de passe d\'export doit alors faire 8 caractères) ; décochez-la pour partager une liste d\'hôtes sans identifiants.',
    management:
      '<0>Gestion :</0> utilisez les icônes d\'action à côté des éléments pour ajouter des dossiers, ajouter de nouveaux hôtes, modifier les paramètres ou supprimer des entrées.',
    showPassword:
      '<0>Afficher le mot de passe :</0> utilisez le bouton de visibilité du mot de passe pour révéler les mots de passe enregistrés dans l\'arborescence des hôtes au besoin.',
    newConnection:
      '<0>🆕 Entrée Nouvelle connexion :</0> la première ligne de l\'arborescence des hôtes démarre une nouvelle connexion — elle efface le formulaire de protocole à droite de la boîte de dialogue afin que vous puissiez vous connecter à un hôte ponctuel sans d\'abord désélectionner un hôte enregistré.',
    saveAdHoc:
      '<0>Enregistrer une session ponctuelle dans l\'arborescence des hôtes :</0> après vous être connecté via <1>Nouvelle connexion</1>, faites un clic droit sur l\'onglet de la session et choisissez <2>Enregistrer dans l\'arborescence des hôtes…</2> pour conserver la connexion pour plus tard. Les sessions SSH et Telnet sont prises en charge (le chemin de la clé privée et la phrase secrète sont conservés). Dans la boîte de dialogue d\'enregistrement, les dossiers de l\'arborescence des hôtes sont affichés sous forme d\'arborescence afin que vous puissiez choisir directement le dossier de destination, et <3>+ Nouveau dossier</3> crée un dossier sous celui actuellement sélectionné — imbriquable aussi profondément que vous le souhaitez.',
    openAll:
      '<0>Tout ouvrir dans un dossier :</0> Faites un clic droit sur un dossier de l’arborescence des hôtes et choisissez <1>Tout ouvrir</1> pour vous connecter à tous les hôtes qu’il contient d’un coup, y compris ceux des sous-dossiers. Lorsqu’un dossier contient 5 hôtes ou plus, une confirmation est demandée au préalable.',
    netbox:
      "<0>Synchroniser des dossiers depuis NetBox :</0> Dans <1>Paramètres, NetBox</1>, saisissez l'adresse de votre NetBox et un jeton d'API : HoTTY reproduit ses Regions et Sites dans un dossier nommé <2>NetBox</2> au bas de l'arborescence. Il se contente de lire ; rien n'est jamais réécrit. Appuyez sur le bouton à flèches circulaires dans la barre d'outils de l'arborescence pour synchroniser, ou laissez-le s'exécuter une fois à chaque démarrage. Les dossiers de site sont nommés « code nom du site » ; c'est à vous de choisir le champ NetBox qui contient le code, car il varie selon l'organisation.",
    netboxOwnership:
      "<0>Ce que gère la synchronisation :</0> Les noms et la disposition à l'intérieur du dossier NetBox appartiennent à NetBox et sont réécrits à chaque synchronisation ; ces dossiers ne peuvent donc pas être renommés ici. Les hôtes que vous ajoutez dans un dossier de site ne sont jamais touchés. Rien n'est jamais supprimé : un dossier disparu de NetBox est marqué « absent de NetBox » et conservé, car il peut contenir des hôtes que vous avez ajoutés. Sortez un dossier du dossier NetBox et la synchronisation cesse de le déplacer — elle se contente d'en tenir le nom à jour.",
    netboxPlacement:
      "<0>Classer les hôtes par plage d'adresses IP :</0> Lorsque la synchronisation lit les préfixes, chaque dossier NetBox mémorise les plages IP qui lui sont associées. Saisissez une adresse dans le formulaire Nouvelle session et HoTTY nomme le dossier qui la contient et le présélectionne. Pour trier les hôtes déjà présents, faites un clic droit sur un dossier (ou sur le fond de l'arborescence) et choisissez <1>Trier par plage d'adresses IP…</1> : la liste indique exactement ce qui serait déplacé, ce qui est déjà au bon endroit, et ce qu'aucun dossier — ou plusieurs dossiers — revendique. Rien ne bouge tant que vous n'avez pas appuyé sur le bouton, et tout ce que vous décochez reste en place. Quand deux dossiers revendiquent la même plage, HoTTY ne tranche pas : il laisse ces hôtes tels quels et le signale. Un hôte peut aussi être déplacé seul : son menu contextuel nomme le dossier de destination, ou explique pourquoi il ne bougera pas — aucun dossier ne couvre l'adresse, plusieurs la couvrent, ou ce n'est pas une adresse. Le tri de tout l'arbre dispose désormais aussi d'un bouton dans Paramètres, NetBox, là où on le cherche.",
    credentialSets:
      "<0>Jeux d'identifiants :</0> Enregistrez une seule fois un nom d'utilisateur, un mot de passe et un mot de passe enable dans <1>Paramètres, Identifiants</1>, puis choisissez le jeu dans le champ <2>Identifiants</2> d'un hôte au lieu de les saisir pour chaque hôte. Modifiez le jeu et tous les hôtes qui l'utilisent se connectent avec les nouvelles valeurs. Ctrl+Maj+E envoie le mot de passe enable du jeu. Supprimer un jeu laisse ses hôtes sans connexion enregistrée ; la confirmation indique combien. Un hôte dont le jeu a disparu ne se connecte pas tant que vous n'en choisissez pas un autre. L'export d'hôtes emporte les jeux qu'ils utilisent.",
    sshKeys:
      "<0>Clés SSH :</0> <1>Paramètres, Clés SSH</1> génère une paire de clés et gère celles déjà présentes dans votre dossier <2>.ssh</2>. Choisissez Ed25519 sauf si un équipement impose autre chose. Les clés sont écrites comme des fichiers OpenSSH ordinaires, donc PuTTY, WinSCP et la commande <3>ssh</3> les lisent aussi, et chaque nouvelle clé est verrouillée pour que seul votre compte puisse l'ouvrir. Chaque ligne permet de copier la clé publique, de l'enregistrer dans un fichier ou d'afficher la ligne à coller dans <4>authorized_keys</4> sur le serveur. Seules les clés créées par HoTTY peuvent être supprimées ici. La même ligne de clé apparaît dans le formulaire de connexion et dans le formulaire d'ajout d'hôte de l'arbre des hôtes : tous deux affichent cette liste et peuvent en générer une nouvelle sans quitter le formulaire.",
  },

  layout: {
    summary: 'Maîtriser la disposition',
    flexibleTabs:
      "<0>Onglets flexibles :</0> faites glisser un onglet sur un volet ou une barre latérale pour l'y afficher, sur un onglet à l'écran pour prendre son volet, ou sur le groupe « Masqués » pour le mettre de côté sans le fermer. Les onglets masqués se réordonnent par glisser-déposer, et un clic du milieu ferme n'importe quel onglet. Faites glisser l'en-tête d'un volet sur un autre volet pour les échanger.",
    dock:
      "<0>Le dock :</0> la colonne d'icônes et la liste des onglets se déplacent ensemble. Placez-les sur n'importe quel bord de la fenêtre avec les quatre boutons au-dessus des onglets ou en faisant glisser la poignée à côté ; <1>Paramètres → Apparence → Position du dock</1> fait de même. Un onglet à l'écran porte le numéro de son volet, et le même numéro figure dans le coin de ce volet. Un onglet masqué indique à quoi il est connecté ou, en jaune, la dernière ligne de sortie arrivée pendant qu'il était masqué. En haut ou en bas, les onglets masqués qui ne tiennent pas sont regroupés sous un bouton.",
    resizing:
      '<0>Redimensionnement :</0> redimensionnez tout en faisant glisser les séparateurs ou le <1>point d\'intersection 2D</1> (là où 4 volets se rejoignent).',
    emptyPaneHints:
      '<0>Indices des volets vides :</0> les volets vides (cellules de grille et barres latérales) affichent leur numéro de volet et une invite « Déposer l\'onglet ici » pour que vous sachiez où déposer un onglet.',
    lineWrap:
      '<0>Bascule du retour à la ligne :</0> désactivez <1>Paramètres → Apparence → Retour à la ligne</1> pour activer une barre de défilement horizontale sur les volets de terminal. La vue défile automatiquement pour garder le curseur visible lorsque vous tapez au-delà du bord droit, et revient à la colonne 0 sur Entrée. La barre de défilement verticale reste ancrée au bord droit du volet quelle que soit la position de défilement horizontal.',
    fixedTerminalSize:
      '<0>Taille de terminal fixe :</0> certains équipements réseau (p. ex. Huawei USG/VRP) verrouillent la largeur de leur terminal à la connexion et ignorent les redimensionnements ultérieurs ; l\'édition d\'une commande rappelée qui se replie se désynchronise donc. <1>Paramètres → Général → Terminal → Taille de terminal fixe</1> fige la grille à la largeur négociée à la connexion. <2>Auto</2> ne fige que les appareils reconnus par HoTTY à partir de l\'identification SSH ; vous pouvez aussi forcer l\'option globalement, par connexion dans le formulaire de connexion, ou pour l\'onglet courant depuis son menu contextuel. Un terminal figé affiche une bande teintée lorsque le volet est plus large que la grille, et défile horizontalement lorsqu\'il est plus étroit.',
    multiWindow:
      "<0>Fenêtres multiples :</0> ouvrez une autre fenêtre avec le bouton <1>Nouvelle fenêtre</1> du dock ou avec <2>Ctrl + Shift + N</2> — relancer HoTTY ouvre également une nouvelle fenêtre dans le même processus. Chaque fenêtre conserve ses propres volets et sessions de terminal, tandis que vos paramètres, votre thème, votre arborescence d'hôtes restent partagés et synchronisés entre toutes les fenêtres.",
  },

  copyPaste: {
    summary: 'Copier et coller',
    copy:
      '<0>Copier :</0> sélectionnez simplement du texte dans le terminal. Le contenu est automatiquement copié dans votre presse-papiers lors de la sélection.',
    paste:
      '<0>Coller :</0> faites un clic droit n\'importe où dans le terminal ou utilisez <1>Ctrl + V</1>.',
    safety:
      '<0>Vérification de sécurité :</0> une boîte de dialogue <1>Confirmation de collage</1> apparaîtra si vous essayez de coller plusieurs lignes. Cela empêche l\'exécution accidentelle de commandes dangereuses.',
  },

  logging: {
    summary: 'Journalisation de session et Visionneuse de journaux',
    sessionLogging:
      '<0>Journalisation de session :</0> activez la journalisation automatique dans <1>Paramètres → Général</1>. Toute la sortie du terminal est enregistrée sous forme de fichiers <2>.log</2> horodatés dans le dossier que vous spécifiez.',
    folderApproval:
      '<0>Approbation du dossier :</0> la première fois que HoTTY utilise un dossier de journalisation — que vous démarriez une session, activiez la journalisation ou ouvriez la Visionneuse de journaux — une boîte de dialogue de confirmation native vous demande d\'approuver ce dossier. Choisir un dossier via le bouton <1>Parcourir...</1> l\'approuve automatiquement. Les approbations persistent d\'un lancement à l\'autre de l\'application (enregistrées sous <2>%APPDATA%\\com.hotty.terminal\\approved_log_dirs.json</2>), de sorte que vous ne voyez la boîte de dialogue qu\'une fois par dossier. Ce mécanisme existe pour qu\'un chemin saisi ou importé ne puisse pas accorder silencieusement l\'accès aux journaux.',
    logViewer:
      '<0>Visionneuse de journaux :</0> ouvrez <1>Nouvelle session → Visionneuse de journaux</1> à la fin de la liste des onglets pour un volet dédié à la consultation des journaux. Les fichiers sont classés par jour sous l’équipement dont ils proviennent, avec un point rouge sur celui encore en cours d’écriture. Appuyez sur le nom du dossier en haut pour ouvrir un autre dossier. Un fichier encore en cours d’écriture s’ouvre en suivant sa fin, de sorte que les nouvelles lignes défilent à l’écran ; faites défiler vers le haut pour arrêter.',
    fileTypes:
      "<0>Types de fichier :</0> Un journal de session s’ouvre en texte brut, de même qu’un fichier Markdown (<1>.md</1>). Un journal Ping Monitor (<2>.csv</2>) s’ouvre en tableau ; le sélecteur à côté du nom du fichier le ramène au texte brut. La recherche fonctionne de la même façon dans chaque vue.",
    pingCsv:
      '<0>CSV du Moniteur ping :</0> le Moniteur ping enregistre ses résultats dans le même dossier de journalisation défini dans <1>Paramètres → Général</1>, ses fichiers apparaissent donc dans la Visionneuse de journaux à côté de vos journaux de session. Appuyez sur <2>Enregistrer en CSV</2> pour démarrer un fichier ; si aucun dossier n’est encore défini, les Paramètres s’ouvrent à la place.',
    search:
      '<0>Recherche :</0> utilisez la barre de recherche dans la Visionneuse de journaux pour trouver du texte, et choisissez Lignes correspondantes pour ne voir que les lignes qui correspondent. Basculez le bouton <1>.*</1> pour passer de la recherche en texte brut à la recherche par expression régulière.',
  },

  fileServer: {
    summary:
      'Serveur de fichiers (TFTP / SFTP)',
    intro:
      'Ouvrez le panneau Serveur de fichiers via <0><1></1> Nouvelle session</0> → <2>« File Server »</2>. Choisissez un dossier à partager, puis activez TFTP et/ou SFTP avec leurs interrupteurs pour que les équipements réseau (p. ex. Cisco) puissent récupérer ou envoyer du firmware via le LAN. Le haut du panneau indique l’adresse que les équipements doivent utiliser, et chaque serveur en marche indique quoi saisir sur l’équipement, avec un bouton de copie.',
    serve:
      '<0>Dossier partagé :</0> Appuyez sur le bouton de dossier en haut pour le choisir. Seuls les fichiers qu’il contient sont accessibles ; la traversée de chemin et les échappements par lien symbolique sont bloqués.',
    tftp:
      '<0>TFTP :</0> UDP (port 69 par défaut). La méthode classique pour charger le firmware Cisco IOS avec <1>copy tftp: flash:</1>. Téléchargement seul par défaut ; choisissez <2>Accepter les envois</2> pour les transferts équipement→PC.',
    sftp:
      '<0>SFTP :</0> Basé sur SSH (port 2222 par défaut) avec authentification par identifiant/mot de passe. La clé d\'hôte est générée automatiquement et stockée chiffrée.',
    firewall:
      '<0>Pare-feu Windows :</0> Chaque serveur vérifie le pare-feu avant que vous le démarriez. Si le trafic entrant est bloqué, il l’indique et propose <1>Autoriser via le pare-feu</1> (un clic, administrateur requis).',
    security:
      '<0>Sécurité :</0> Un serveur en marche expose le dossier choisi à votre réseau local. Ne partagez que des fichiers de confiance et laissez les envois désactivés sauf si vous en avez besoin — le panneau vous avertit tant qu’un serveur en marche accepte les envois.',
  },

  whois: {
    summary: 'Recherche Whois',
    intro:
      'Ouvrez le volet via <0><1></1> Nouvelle session</0> → <2>« Recherche Whois »</2>. Saisissez une adresse IP, un domaine ou un numéro d’AS pour voir son titulaire et où signaler un abus. Une URL ou une adresse e-mail convient aussi.',
    sources:
      '<0>Services interrogés :</0> Le registre compétent, en RDAP (HTTPS). Les domaines comme .jp, .io et .de passent par le WHOIS classique sur le port TCP 43. L’AS qui annonce une adresse provient de RIPEstat.',
    privacy:
      '<0>Données envoyées :</0> Votre recherche est transmise à ces services, uniquement quand vous appuyez sur Rechercher. Les adresses privées et les noms comme nas.local sont traités sur ce PC et jamais envoyés. Un nom d’hôte sous un domaine public est envoyé tel quel.',
    enable:
      '<0>Activer / désactiver :</0> Le volet peut être désactivé dans <1>Paramètres → Fonctionnalités</1>.',
  },
  interfaceTraffic: {
    summary: 'Trafic des interfaces (SNMP)',
    intro:
      'Ouvrez le volet Trafic des interfaces via <0><1></1> Nouvelle session</0> → <2>« Interface Traffic »</2>. Il interroge un équipement réseau en SNMP et affiche le débit par interface en temps réel, à côté de vos terminaux.',
    connect:
      '<0>Connexion :</0> Saisissez l’hôte ou l’adresse IP de l’équipement, choisissez <1>v2c</1> (chaîne de communauté) ou <2>v3</2> (nom d’utilisateur et niveau de sécurité), puis appuyez sur Se connecter et surveiller. Les équipements déjà utilisés sont listés au-dessus du formulaire ; appuyez sur l’un d’eux pour le remplir.',
    monitoring:
      '<0>Pendant la surveillance :</0> Le formulaire se replie en une ligne indiquant l’équipement, avec l’intervalle et Arrêter. <1>Modifier</1> arrête et revient au formulaire. Les débits apparaissent à partir du deuxième sondage, car le premier fixe la référence — le tableau affiche un compte à rebours jusque-là.',
    columns:
      '<0>Colonnes :</0> Réception et émission affichent une barre d’utilisation, le débit et un graphique des sondages récents ; survolez pour voir <1>%</1> et <2>pps</2>. Les erreurs et rejets n’apparaissent que s’ils ont augmenté depuis le dernier sondage. Cliquez sur une ligne pour un graphique plus grand, sur une colonne pour trier, et laissez <3>En service uniquement</3> activé pour masquer les interfaces inactives.',
    v3:
      '<0>Sécurité SNMP v3 :</0> <1>noAuthNoPriv</1>, <2>authNoPriv</2> (authentification MD5/SHA) et <3>authPriv</3> (ajoute le chiffrement DES/AES) sont pris en charge, avec un nom de contexte facultatif. noAuthNoPriv transmet tout sans authentification ni chiffrement.',
    counters:
      '<0>Compteurs 64 bits :</0> Utilisés lorsque l\'équipement propose <1>ifXTable</1>. Les équipements limités aux compteurs 32 bits fonctionnent toujours, mais le volet le signale : ceux-ci débordent en 34 secondes environ sur un lien 1 Gbit/s saturé.',
    remember:
      '<0>Équipements enregistrés :</0> Un équipement saisi à la main reste dans la liste Déjà utilisés, commune à tous les volets, sans ses mots de passe ; × l’oublie. Pour conserver une communauté ou un mot de passe v3, définissez-les sur l’hôte dans l’arborescence (sélectionnez-le et cochez <1>SNMP</1> dans son formulaire) ou dans un jeu d’identifiants partagé par plusieurs hôtes ; choisissez ensuite l’hôte sous Arborescence des hôtes. La connexion est chiffrée avec Windows DPAPI et suit les exports de l’arborescence.',
    enable:
      '<0>Activer / désactiver :</0> Le volet peut être désactivé dans <1>Paramètres → Fonctionnalités</1>.',
  },

  mcp: {
    summary: "Apps d’IA (MCP)",
    body:
      "Activez Réglages → MCP → Autoriser le contrôle depuis les apps d’IA, choisissez votre app (Claude Desktop, Claude Code, VS Code, Cursor, Gemini CLI, Codex), cliquez sur Copier le réglage et collez-le dans les réglages MCP de cette app (pour Claude Desktop : Settings → Developer → Edit Config), puis redémarrez l’app. Elle peut alors lister vos onglets, lire leurs écrans et journaux et consulter les hôtes enregistrés. Elle peut aussi ouvrir dans un nouvel onglet un hôte enregistré ou un shell de ce PC (PowerShell, Invite de commandes, WSL, Git Bash). Chaque commande, touche (sauf Ctrl+C), connexion ou fermeture affiche d’abord dans HoTTY une demande d’approbation portant le nom de l’app ; rien ne s’exécute si vous refusez ou ne répondez pas en deux minutes. Les mots de passe et les clés ne lui sont jamais accessibles. Ce que l’app lit est envoyé au service d’IA qu’elle utilise. Une icône de prise s’affiche dans le dock tant qu’une app est connectée. Si l'app donne une raison, la boîte de dialogue l'affiche sous son nom ; c'est ce que dit l'app elle-même. Une commande renvoie sa sortie quand l'invite revient. Elle peut aussi démarrer et arrêter le Ping Monitor et l’Interface Traffic et lire leurs résultats ; le démarrage demande votre accord, et la communauté SNMP ne quitte jamais HoTTY.",
  },

  themes: {
    summary: 'Thèmes et apparence',
    builtIn:
      'Basculez entre les thèmes intégrés (<0>Dark</0>, <1>Medium</1>, <2>Light</2>) dans <3>Paramètres → Apparence → Thème</3>.',
    customThemes:
      '<0>Thèmes personnalisés :</0> cliquez sur <1>« + Créer un thème personnalisé »</1> pour ouvrir l\'éditeur de thème. Ajustez n\'importe quelle variable de couleur et enregistrez sous un nom personnalisé. Les thèmes personnalisés peuvent être modifiés ou supprimés à tout moment.',
    futuristic:
      '<0>Effets futuristes :</0> la section <1>Effets futuristes</1> de l\'éditeur de thème ajoute une lueur néon optionnelle sur les volets actifs et les icônes de la barre latérale, un flou d\'arrière-plan glassmorphisme sur les fenêtres modales, et une épaisseur de trait d\'icône configurable.',
    unusedPane:
      '<0>Arrière-plan des volets inutilisés :</0> dans <1>Paramètres → Apparence</1>, choisissez une couleur unie ou une image personnalisée à afficher dans les volets de grille vides.',
    language:
      '<0>Langue de l\'interface :</0> changez la langue de l\'interface dans <1>Paramètres → Général → Langue d\'affichage</1>. HoTTY est disponible en English, 日本語, 简体中文, 繁體中文, 한국어, Русский, Español et Français — le changement s\'applique instantanément.',
  },
};
