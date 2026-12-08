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
    sendMessage: "Envoyer le message dans la boîte de dialogue Demander à l'IA",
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
      '<0>Bascule du retour à la ligne :</0> désactivez <1>Paramètres → Apparence → Retour à la ligne</1> pour activer une barre de défilement horizontale sur les volets de terminal. La vue défile automatiquement pour garder le curseur visible lorsque vous tapez au-delà du bord droit, et revient à la colonne 0 sur Entrée. La barre de défilement verticale et le marqueur de prompt restent ancrés au bord droit du volet quelle que soit la position de défilement horizontal.',
    fixedTerminalSize:
      '<0>Taille de terminal fixe :</0> certains équipements réseau (p. ex. Huawei USG/VRP) verrouillent la largeur de leur terminal à la connexion et ignorent les redimensionnements ultérieurs ; l\'édition d\'une commande rappelée qui se replie se désynchronise donc. <1>Paramètres → Général → Terminal → Taille de terminal fixe</1> fige la grille à la largeur négociée à la connexion. <2>Auto</2> ne fige que les appareils reconnus par HoTTY à partir de l\'identification SSH ; vous pouvez aussi forcer l\'option globalement, par connexion dans le formulaire de connexion, ou pour l\'onglet courant depuis son menu contextuel. Un terminal figé affiche une bande teintée lorsque le volet est plus large que la grille, et défile horizontalement lorsqu\'il est plus étroit.',
    multiWindow:
      "<0>Fenêtres multiples :</0> ouvrez une autre fenêtre avec le bouton <1>Nouvelle fenêtre</1> du dock ou avec <2>Ctrl + Shift + N</2> — relancer HoTTY ouvre également une nouvelle fenêtre dans le même processus. Chaque fenêtre conserve ses propres volets et sessions de terminal, tandis que vos paramètres, votre thème, votre arborescence d'hôtes et vos favoris restent partagés et synchronisés entre toutes les fenêtres. Un chat IA peut même être lié à un terminal exécuté dans une autre fenêtre.",
  },

  copyPaste: {
    summary: 'Copier et coller',
    copy:
      '<0>Copier :</0> sélectionnez simplement du texte dans le terminal ou cliquez sur un <1>Marqueur de terminal</1> pour sélectionner un bloc entier. Le contenu est automatiquement copié dans votre presse-papiers lors de la sélection.',
    paste:
      '<0>Coller :</0> faites un clic droit n\'importe où dans le terminal ou utilisez <1>Ctrl + V</1>.',
    safety:
      '<0>Vérification de sécurité :</0> une boîte de dialogue <1>Confirmation de collage</1> apparaîtra si vous essayez de coller plusieurs lignes. Cela empêche l\'exécution accidentelle de commandes dangereuses.',
  },

  markers: {
    summary: 'Marqueurs de terminal',
    redTitle: 'Ligne rouge/orange : Prompt',
    redDesc: 'Indique où vous avez saisi une commande.',
    blueTitle: 'Ligne bleue : Sortie',
    blueDesc: 'Indique le résultat/la sortie d\'une commande.',
    tip:
      '<0>Astuce :</0> cliquez sur un marqueur pour sélectionner le bloc entier. Faites un clic droit dessus pour interroger rapidement l\'IA à propos de cette sortie spécifique.',
  },

  logging: {
    summary: 'Journalisation de session et Visionneuse de journaux',
    sessionLogging:
      '<0>Journalisation de session :</0> activez la journalisation automatique dans <1>Paramètres → Général</1>. Toute la sortie du terminal est enregistrée sous forme de fichiers <2>.log</2> horodatés dans le dossier que vous spécifiez.',
    folderApproval:
      '<0>Approbation du dossier :</0> la première fois que HoTTY utilise un dossier de journalisation — que vous démarriez une session, activiez la journalisation ou ouvriez la Visionneuse de journaux — une boîte de dialogue de confirmation native vous demande d\'approuver ce dossier. Choisir un dossier via le bouton <1>Parcourir...</1> l\'approuve automatiquement. Les approbations persistent d\'un lancement à l\'autre de l\'application (enregistrées sous <2>%APPDATA%\\com.hotty.terminal\\approved_log_dirs.json</2>), de sorte que vous ne voyez la boîte de dialogue qu\'une fois par dossier. Ce mécanisme existe pour qu\'un chemin saisi ou importé ne puisse pas accorder silencieusement l\'accès aux journaux.',
    aiChatLogging:
      '<0>Journaux du chat IA :</0> Lorsque la journalisation est active, chaque conversation du chat IA est ajoutée à un fichier Markdown (<1>...-AICHAT-....md</1>) dans le même dossier et apparaît dans la visionneuse de journaux. Les images jointes sont signalées mais non enregistrées. Démarrer un nouveau chat, fermer un onglet ou changer de fournisseur IA commence un nouveau fichier. Le texte que vous saisissez est enregistré tel quel : évitez de taper des identifiants dans le chat.',
    logViewer:
      '<0>Visionneuse de journaux :</0> ouvrez <1>Nouvelle session → Visionneuse de journaux</1> à la fin de la liste des onglets pour un volet dédié à la consultation des journaux. Les fichiers sont classés par jour sous l’équipement ou le chat dont ils proviennent, avec un point rouge sur celui encore en cours d’écriture. Appuyez sur le nom du dossier en haut pour ouvrir un autre dossier. Un fichier encore en cours d’écriture s’ouvre en suivant sa fin, de sorte que les nouvelles lignes défilent à l’écran ; faites défiler vers le haut pour arrêter.',
    fileTypes:
      '<0>Types de fichiers :</0> un journal de session s’ouvre en texte brut. Une transcription de chat IA (<1>.md</1>) s’ouvre mise en forme — titres, tableaux et blocs de code, exactement comme la réponse dans le volet Chat IA. Un journal du Moniteur ping (<2>.csv</2>) s’ouvre sous forme de tableau. Le choix à côté du nom du fichier ramène l’un ou l’autre au texte brut, et la recherche fonctionne de la même façon dans chaque affichage.',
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
      '<0>Équipements enregistrés :</0> Chaque équipement auquel vous vous connectez est conservé dans la liste Déjà utilisés, partagée par tous les volets ; × en oublie un. Cochez <1>Mémoriser aussi les mots de passe</1> pour enregistrer aussi les identifiants — ils sont chiffrés avec Windows DPAPI avant d’être enregistrés.',
    enable:
      '<0>Activer / désactiver :</0> Le volet peut être désactivé dans <1>Paramètres → Fonctionnalités</1>.',
  },

  webBrowser: {
    summary: 'Navigateur web et favoris',
    intro:
      'Ouvrez des pages web dans HoTTY grâce à un navigateur intégré — pratique pour les interfaces web d’administration des équipements réseau (routeurs, commutateurs, iLO/iDRAC) à côté de vos terminaux. Choisissez <1>🌐 Web</1> dans le menu <0>Nouvelle session</0>, puis cliquez sur <2>🆕 Nouveau navigateur web</2> pour un onglet vierge, ou double-cliquez sur un favori enregistré pour ouvrir ce site.',
    bookmarks:
      '<0>Favoris :</0> Organisez les sites dans une arborescence de dossiers dans la boîte de dialogue <1>Web</1> : ajoutez, renommez, supprimez et glissez pour réorganiser. Double-cliquez sur un favori pour l’ouvrir dans un nouveau volet de navigateur. Pendant la navigation, le bouton des favoris de la barre d’outils affiche vos favoris enregistrés pour un accès rapide.',
    openAll:
      '<0>Ouvrir tous les favoris :</0> Faites un clic droit sur un dossier de favoris — dans la boîte de dialogue <1>Web</1> ou la liste des favoris du navigateur — et choisissez <2>Tout ouvrir</2> pour ouvrir chaque favori qu’il contient (y compris les sous-dossiers), chacun dans son propre volet de navigateur. Lorsqu’un dossier contient 5 favoris ou plus, une confirmation est demandée au préalable.',
    star:
      '<0>★ Ajouter cette page aux favoris :</0> Pendant la navigation, cliquez sur le bouton <1>★</1> de la barre d’outils pour enregistrer la page actuelle dans le dossier de votre choix.',
    toolbar:
      '<0>Barre d’outils :</0> Précédent, Suivant, Recharger/Arrêter et une barre d’adresse. Seules les adresses <1>http://</1> et <2>https://</2> sont autorisées ; une adresse saisie sans schéma utilise <3>http://</3> par défaut. Le texte qui n’est pas une adresse web fait l’objet d’une recherche sur le web.',
    passwords:
      '<0>Connexions et mots de passe :</0> Le navigateur conserve vos sessions de connexion et peut enregistrer et remplir automatiquement les mots de passe, stockés dans le profil de navigateur chiffré propre à HoTTY (distinct de votre Edge/Chrome système).',
    clearData:
      '<0>Effacer les données de navigation :</0> Ouvrez le menu ⋯ Plus de la barre d’outils et choisissez Effacer les données de navigation pour effacer les cookies et données de sites, le cache, l’historique, les mots de passe enregistrés et la saisie automatique — vous choisissez quoi supprimer. Vos favoris et les paramètres de HoTTY sont toujours conservés.',
    enable:
      '<0>Activer / désactiver :</0> L’entrée Web du menu Nouvelle session peut être désactivée dans <1>Paramètres → Fonctionnalités</1>.',
  },


  aiQuickStart: {
    summary: 'Guide de démarrage rapide de l\'IA',
    intro:
      'HoTTY intègre une IA capable d\'analyser la sortie du terminal, d\'expliquer les erreurs, de suggérer des correctifs et même d\'exécuter des commandes pour vous. Voici comment démarrer en 3 étapes :',
    step1:
      '<0>Choisissez un fournisseur :</0> allez dans <1>Paramètres → IA → Fournisseur d\'IA</1> et sélectionnez-en un. <2>Google AI Studio (Gemini)</2> ou <3>Vertex AI</3> sont recommandés — voir le tableau comparatif ci-dessous.',
    step2:
      '<0>Connectez-vous :</0> le formulaire de connexion du fournisseur sélectionné apparaît juste sous le sélecteur de fournisseur dans <1>Paramètres → IA</1> — saisissez-y vos identifiants.',
    step3:
      '<0>Commencez à discuter :</0> saisissez une question, ou sélectionnez du texte dans le terminal, faites un clic droit et saisissez votre question dans le champ <1>« Demander à l\'IA »</1>.',
    outro:
      'C\'est tout ! Vous pouvez commencer à poser des questions tout de suite — aucune configuration complexe nécessaire.',
  },

  aiFeatures: {
    summary: 'Aperçu des fonctionnalités d\'IA',
    aiChatHeading: 'Chat IA',
    aiChatIntro:
      "Cliquez sur <0><1></1> Nouvelle session</0> → <2>« Chat IA »</2> pour ouvrir le volet de chat IA. À l'intérieur, la bande d'onglets en haut vous permet de conserver plusieurs conversations en parallèle — utilisez <3>+</3> pour démarrer un nouvel onglet, et faites un clic droit sur un onglet pour effacer sa conversation. Saisissez votre question et appuyez sur <4>Ctrl + Entrée</4> pour l'envoyer.",
    linkedTerminal:
      '<0>Terminaux surveillés :</0> démarrer la Surveillance IA sur un terminal l\'ajoute à votre onglet de chat IA actif — activez-la sur plusieurs terminaux et une seule conversation les surveille tous à la fois. Chaque terminal surveillé apparaît sous forme de pastille à gauche de la barre d\'outils d\'AI Chat, avec le numéro du volet qui l\'affiche ; cliquez sur une pastille pour aller à ce terminal, sur son × pour arrêter de le surveiller, ou sur le + après les pastilles pour en choisir un autre dans un menu (un terminal déconnecté est grisé et se relie automatiquement à la reconnexion). Lorsque plusieurs terminaux sont surveillés, l\'IA dirige chaque commande vers le bon ; sinon elle s\'exécute sur le terminal utilisé le plus récemment. Utilisez + dans la barre d\'onglets pour une conversation distincte avec son propre ensemble de terminaux.',
    streamWatchdog:
      '<0>Chien de garde du flux :</0> si un fournisseur d\'IA cesse d\'envoyer des données au milieu d\'une réponse (coupure réseau, backend bloqué), la requête en cours est automatiquement annulée après 3 minutes de silence et un message d\'erreur apparaît dans le chat — finis les états « diffusion » bloqués.',
    attachImages:
      '<0>Joindre des images :</0> Collez une image (Ctrl + V), déposez des fichiers image sur la zone de message ou utilisez le bouton trombone pour envoyer des captures à l\'IA. PNG, JPEG, WebP et GIF sont pris en charge (jusqu\'à 5 images, 5 Mo chacune). Le modèle sélectionné doit prendre en charge les images.',
    answerLanguage:
      '<0>Langue des réponses :</0> Par défaut, l\'IA répond dans la langue de l\'interface : changer <1>Paramètres → Général → Langue d\'affichage</1> change donc aussi la langue de ses réponses. Pour en fixer une autre, ouvrez le <2>bouton du modèle</2> à côté de la zone de message et choisissez une langue — <3>Auto</3> suit l\'interface et indique de quelle langue il s\'agit actuellement. Ce choix est partagé par toutes les conversations de toutes les fenêtres, y compris celles déjà en cours, et s\'applique à partir de votre message suivant. Les commandes, la sortie du terminal, les chemins de fichiers et les identifiants ne sont jamais traduits.',
    localLlmHeading: "LLM local",
    localLlmBody: "Paramètres → IA → Fournisseur d'IA → LLM local se connecte à tout serveur doté d'une API compatible OpenAI (Ollama, LM Studio, llama.cpp, vLLM), sur ce PC ou sur votre réseau local. Saisissez son adresse (par exemple http://localhost:11434) et, si le serveur l'exige, une clé d'API. Rien n'est facturé. Un serveur sur une autre machine demande votre consentement une fois. Les petits modèles peuvent ne pas respecter la règle d'une commande par réponse : par défaut, seules les commandes de la liste blanche s'exécutent automatiquement. Si les réponses semblent oublier le début d'une longue sortie, augmentez la longueur de contexte du serveur (Ollama : OLLAMA_CONTEXT_LENGTH).",
    mcpHeading: "Apps d’IA (MCP)",
    mcpBody:
      "Activez Réglages → MCP → Autoriser le contrôle depuis les apps d’IA, choisissez votre app (Claude Desktop, Claude Code, VS Code, Cursor, Gemini CLI, Codex), cliquez sur Copier le réglage et collez-le dans les réglages MCP de cette app (pour Claude Desktop : Settings → Developer → Edit Config), puis redémarrez l’app. Elle peut alors lister vos onglets, lire leurs écrans et journaux et consulter les hôtes enregistrés. Chaque commande, touche (sauf Ctrl+C), connexion ou fermeture affiche d’abord dans HoTTY une demande d’approbation portant le nom de l’app ; rien ne s’exécute si vous refusez ou ne répondez pas en deux minutes. Les mots de passe et les clés ne lui sont jamais accessibles. Ce que l’app lit est envoyé au service d’IA qu’elle utilise. Une icône de prise s’affiche dans le dock tant qu’une app est connectée. Si l'app donne une raison, la boîte de dialogue l'affiche sous son nom ; c'est ce que dit l'app elle-même. Une commande renvoie sa sortie quand l'invite revient.",
    ownWindowHeading: "AI Chat dans sa propre fenêtre",
    ownWindowBody:
      "Le bouton de fenêtre, à l'extrémité droite de la barre d'outils d'AI Chat, déplace tout le panneau — chaque conversation, ses terminaux suivis et ceux ouverts par l'IA — vers une fenêtre dédiée, laissant toute la fenêtre HoTTY au terminal. Le même bouton le ramène. Dans cette fenêtre, un bouton d'épingle la garde au premier plan, et sa position et sa taille sont mémorisées. Une conversation n'existe qu'à un seul endroit : le bouton est donc grisé pendant la réception d'une réponse, l'exécution d'une commande ou l'attente d'une confirmation. Fermer la fenêtre met fin à ses conversations et demande confirmation s'il y a quelque chose à perdre. Le menu contextuel d'un onglet de terminal propose aussi « Suivre dans la fenêtre AI Chat ».",
    askAiHeading: 'Demander à l\'IA (clic droit)',
    askAiBody:
      'Sélectionnez du texte dans le terminal (ou cliquez sur un <0>Marqueur de terminal</0> pour sélectionner tout un bloc de sortie), puis faites un clic droit et saisissez votre question dans le champ <1>« Demander à l\'IA »</1> — appuyez sur Entrée pour envoyer. HoTTY ouvre le chat IA avec votre question et le texte sélectionné.',
    interactiveHeading: 'Mode interactif (exécution de commandes)',
    interactiveBody:
      'Lorsque l\'IA suggère une commande, elle peut l\'envoyer directement à votre session de terminal pour exécution. Vous verrez la commande avant son exécution, vous gardez donc le contrôle. Lorsqu\'une commande suggérée attend votre confirmation, vous pouvez l\'exécuter ou cliquer sur « Ignorer » pour la refuser ; le refus est signalé à l\'IA, qui peut alors proposer une autre approche.',
    executionHeading: 'Mode d\'exécution et exécution automatique',
    executionBody:
      'Le <0>mode d\'exécution</0>, à l\'extrémité droite de la barre d\'outils du chat IA, contrôle la façon dont les commandes suggérées par l\'IA s\'exécutent : Demander à chaque fois ou Auto. En Auto, chaque commande est jugée et s\'exécute automatiquement ou attend une confirmation manuelle ; le bouton Max à côté ouvre la limite d\'exécutions, la pause (qui arrête l\'exécution automatique sans changer le mode) et un lien vers les paramètres de sécurité. Configurez la limite d\'exécutions consécutives et le <1>délai d\'inactivité de réponse de l\'appareil</1> (par défaut 10 secondes ; 0 désactive) dans <2>Paramètres → IA → Exécution de commandes</2>. Lorsqu\'une commande commence par <3>sleep N</3> (ex. <4>sleep 120 &amp;&amp; validate</4>), HoTTY attend ces secondes localement au lieu d\'envoyer le sleep à l\'appareil — afin que le délai d\'inactivité ne se déclenche pas à tort pendant l\'attente — puis exécute ensuite toute commande chaînée ; basculez cela et son délai maximal dans <5>Paramètres → IA</5>.',
    safetyHeading: 'Classificateur de sûreté des commandes (liste blanche / liste noire / IA)',
    safetyBody:
      'La façon dont chaque commande est jugée pour l\'exécution automatique est décidée par trois couches, configurables dans <0>Paramètres → IA → Exécution de commandes</0>. La <1>liste noire</1> est vérifiée en premier — une correspondance ne s\'exécute jamais automatiquement (une exécution manuelle reste proposée). Deux planchers non modifiables se placent au-dessus des deux listes : une commande qui redirige, enchaîne, substitue ou contient une parenthèse hors guillemets ne s\'exécute jamais automatiquement, pas plus qu\'une commande capable d\'envoyer des données hors de cette machine (curl, wget, nc, nmap, whois et similaires) ; celles-ci demandent toujours, quelle que soit la stratégie choisie. La <2>liste blanche</2> exécute automatiquement les commandes manifestement en lecture seule, sauf avec une option qui lance un autre programme ou écrit un fichier (comme sort -o ou rg --pre). Tout ce qui se situe entre les deux est envoyé à l\'<3>IA</3>, qui juge si cela modifie la configuration ; seules les commandes jugées en lecture seule avec une confiance suffisante s\'exécutent automatiquement, tout le reste demande confirmation. Les deux listes sont entièrement modifiables : un mot unique correspond à une commande de base (ex. <4>docker</4>), et une entrée avec des espaces correspond comme sous-chaîne (ex. <5>rm -rf</5>, <6>git push</6>) ; chaque liste possède un bouton <7>Réinitialiser par défaut</7>. Choisissez la stratégie (Statique / IA / <8>Hybride</8>, par défaut) et le seuil de confiance de l\'IA au même endroit. Chaque bloc d\'exécution porte une ligne de verdict en couleur — Sûr · liste blanche, Sûr · IA, À vérifier · IA, Bloqué ou Confirmation requise — et un clic déploie la raison complète, afin qu\'une exécution sûre de routine reste discrète tout en gardant la décision à un clic.',
    personasHeading: 'Personas',
    personasBody:
      'Basculez entre les rôles d\'IA (Assistant général, Expert réseau, Analyste sécurité, etc.) depuis le bouton du modèle à côté de la zone de message. Chaque persona possède un prompt système adapté à ce domaine. Cliquez sur l\'indicateur <0>prompt système</0> pour inspecter l\'instruction exacte envoyée au modèle et la copier dans le presse-papiers.',
    personasNetworkExpert:
      'Le persona <0>Expert réseau</0> prépare automatiquement un terminal lié : lorsque son chat est lié à une session active, il identifie automatiquement l\'appareil et désactive la pagination avant même que vous ne demandiez quoi que ce soit. Basculer le terminal lié vers un autre appareil démarre d\'abord un nouveau chat, tandis que se reconnecter au même appareil ne fait que redésactiver la pagination et conserve votre conversation.',
    connectHeading: "Terminaux ouverts par l'IA",
    connectBody:
      "Lorsqu'une investigation le nécessite, l'IA peut demander à HoTTY de lui ouvrir un terminal : un <0>shell du PC</0> (pour lancer ping, tracert ou nslookup depuis votre ordinateur) ou une <1>session SSH/Telnet vers un voisin</1> découvert avec CDP/LLDP. La demande apparaît sous forme de carte dans la discussion, avec la cible, l'identifiant et la provenance des identifiants ; vous l'approuvez ou la refusez à cet endroit. Les sessions ouvertes par l'IA n'ont pas d'onglet — leur sortie est capturée pour l'IA et apparaît dans la conversation — et s'affichent sous forme de puces à côté des terminaux surveillés, où vous pouvez en ouvrir une comme véritable onglet ou la déconnecter. Elles sont limitées par conversation, fermées automatiquement lorsqu'elles sont inactives et fermées avec la conversation. Configurez la politique, le shell, la limite et le délai d'inactivité dans <2>Paramètres → IA</2> ; la réutilisation du mot de passe d'un terminal surveillé est désactivée par défaut et demande toujours confirmation. La vérification de la clé d'hôte SSH est inchangée : une première connexion à un équipement inconnu vous demande toujours confirmation.",
  },

  watchMode: {
    summary: 'Mode Surveillance (surveillance par IA)',
    intro:
      'Le mode Surveillance permet à l\'IA de surveiller la sortie d\'une session de terminal et de l\'analyser à la demande — idéal pour les commandes de longue durée ou le suivi de journaux.',
    step1:
      'Cliquez sur l\'icône <0><1></1></0> de n\'importe quel onglet de terminal pour commencer à surveiller. L\'icône devient bleue et l\'onglet reçoit un surlignage arc-en-ciel.',
    step2: 'Exécutez les commandes comme d\'habitude. Toute la sortie est capturée dans une mémoire tampon.',
    step3:
      'Dans l\'<0>onglet de chat IA</0> lié, saisissez simplement votre question — ou faites un clic droit sur le texte du terminal et choisissez <1>Demander à l\'IA</1>. La sortie capturée est automatiquement incluse pour l\'analyse.',
    tip:
      '<0>Astuce :</0> laissez-le collecter la sortie et demandez à l\'IA de résumer ou de trouver les erreurs lorsque vous êtes prêt. La taille limite de la mémoire tampon peut être ajustée dans <1>Paramètres → IA → Limite de la mémoire tampon de la Surveillance IA</1>.',
  },

  chooseProvider: {
    summary: 'Choisir un fournisseur d\'IA',
    intro:
      'HoTTY prend en charge quatre fournisseurs d\'IA. Choisissez celui qui correspond le mieux à vos besoins :',
    thProvider: 'Fournisseur',
    thBestFor: 'Idéal pour',
    thAuth: 'Authentification',
    thStatus: 'Statut',
    geminiName: 'Google AI Studio<0></0>(Gemini)',
    geminiBestFor: 'Usage personnel, offre gratuite disponible',
    geminiAuth: 'OAuth2',
    geminiStatus: 'Entièrement testé',
    vertexName: 'Google Cloud<0></0>Vertex AI',
    vertexBestFor: 'Usage entreprise / production',
    vertexAuth: 'ADC / Compte de service',
    vertexStatus: 'Entièrement testé',
    anthropicName: 'Anthropic<0></0>(Claude)',
    anthropicBestFor: 'Modèles Claude via clé API',
    anthropicAuth: 'Clé API',
    experimental: 'Expérimental',
    experimentalNote: '(non testé — peut ne pas fonctionner comme prévu)',
    openaiName: 'OpenAI',
    openaiBestFor: 'Modèles GPT via clé API',
    openaiAuth: 'Clé API',
    recommendation:
      '<0>Recommandation :</0> en cas de doute, commencez par <1>Google AI Studio (Gemini)</1> — il dispose d\'une offre gratuite et est le fournisseur le plus minutieusement testé.',
  },

  aiSetup: {
    summary: 'Configuration et authentification de l\'IA',
    whereHeading: 'Où saisir mes identifiants ?',
    whereBody1:
      'Tout se trouve dans <0>Paramètres → IA</0> : choisissez-y un fournisseur, et le formulaire de connexion de ce fournisseur apparaît juste en dessous, avec votre état d\'authentification et un bouton de déconnexion.',
    whereBody2:
      'Le <0>panneau de chat IA</0> lui-même n\'a aucun champ d\'identifiants — tant que vous n\'êtes pas connecté, il affiche un bouton <1>Ouvrir les Paramètres</1> qui mène directement à l\'onglet IA. Vous ne vous connectez qu\'une seule fois ; HoTTY se ré-authentifie automatiquement aux lancements suivants, et la déconnexion se fait au même endroit.',
    geminiHeading: 'Google AI Studio (Gemini) — Se connecter avec Google (OAuth2)',
    geminiIntro:
      'Ce fournisseur se connecte avec votre compte Google via OAuth2 — une <0>clé API AI Studio ne peut pas être utilisée</0>. Créez une seule fois votre propre client OAuth (gratuit) :',
    geminiStep1:
      'Dans <0>Google Cloud Console</0> (console.cloud.google.com), créez ou sélectionnez un projet, puis activez la <1>Generative Language API</1> (API et services → Bibliothèque).',
    geminiStep2:
      'Configurez l\'<0>écran de consentement OAuth</0> (API et services) : « Externe » convient. Tant que l\'application est en mode <1>Test</1>, ajoutez votre propre compte Google dans <2>Utilisateurs test</2> — sans cela, Google bloque la connexion.',
    geminiStep3:
      'Créez le client dans API et services → Identifiants → <0>Créer des identifiants → ID client OAuth</0>, type d\'application <1>Application de bureau</1>, puis copiez l\'<2>ID client</2> et le <3>secret client</3>. Aucune URI de redirection n\'est nécessaire — HoTTY écoute automatiquement sur un port localhost temporaire.',
    geminiStep4:
      'Dans HoTTY, ouvrez <0>Paramètres → IA</0>, sélectionnez <1>Google AI Studio (Gemini)</1> comme fournisseur, collez l\'ID client et le secret client dans le formulaire en dessous, puis cliquez sur <2>« Se connecter avec Google »</2>.',
    geminiStep5:
      'Votre navigateur ouvre la page de consentement de Google — approuvez l\'accès dans les 5 minutes. HoTTY reçoit la connexion localement et le chat est prêt à l\'emploi.',
    geminiNote:
      'Les comptes de l\'offre gratuite peuvent voir leurs données utilisées pour l\'entraînement des modèles. Activez la facturation sur votre projet Google Cloud pour vous y soustraire.',
    vertexHeading: 'Google Cloud Vertex AI — ADC ou compte de service',
    vertexStep1:
      'Dans Google Cloud Console, activez la <0>Vertex AI API</0> pour votre projet et vérifiez que votre compte (ou le compte de service) dispose du rôle <1>Utilisateur Vertex AI</1> (roles/aiplatform.user).',
    vertexStep2:
      '<0>ADC (le plus simple) :</0> installez le Google Cloud CLI, puis exécutez :<1></1><2>gcloud auth application-default login</2><3></3>HoTTY détecte ces identifiants automatiquement.',
    vertexStep3:
      '<0>Compte de service (alternative) :</0> créez une clé JSON dans IAM et administration → Comptes de service et enregistrez-la localement ; dans le panneau de connexion, choisissez <1>Compte de service</1> et indiquez le chemin du fichier de clé.',
    vertexStep4:
      'Dans <0>Paramètres → IA</0>, saisissez votre <1>ID de projet Google Cloud</1>, sélectionnez une <2>Région</2>, choisissez le type d\'authentification, puis cliquez sur <3>Se connecter</3>.',
    anthropicHeading: 'Anthropic (Claude) — Clé API',
    anthropicExperimental: '( Expérimental)',
    anthropicStep1:
      'Créez un compte sur <0>console.anthropic.com</0> et ajoutez des crédits API — la facturation de l\'API est distincte d\'un abonnement Claude.ai.',
    anthropicStep2:
      'Créez une clé dans Paramètres → <0>API Keys</0> et copiez-la immédiatement — elle n\'est affichée qu\'une seule fois (elle commence par <1>sk-ant-</1>).',
    anthropicStep3:
      'Dans HoTTY, ouvrez <0>Paramètres → IA</0>, sélectionnez <1>Anthropic</1> comme fournisseur, collez la clé API et cliquez sur Se connecter.',
    anthropicNote:
      'Ce fournisseur est expérimental et n\'a pas été entièrement testé. Certaines fonctionnalités (mode Surveillance, mode interactif, etc.) peuvent ne pas fonctionner comme prévu. Veuillez signaler tout problème rencontré.',
    openaiHeading: 'OpenAI — Clé API',
    openaiExperimental: '( Expérimental)',
    openaiStep1:
      'Créez un compte sur <0>platform.openai.com</0> et configurez la facturation ou les crédits — la facturation de l\'API est distincte de ChatGPT Plus.',
    openaiStep2:
      'Créez une clé dans <0>API keys</0> et copiez-la immédiatement — elle n\'est affichée qu\'une seule fois (elle commence par <1>sk-</1>).',
    openaiStep3:
      'Dans HoTTY, ouvrez <0>Paramètres → IA</0>, sélectionnez <1>OpenAI</1> comme fournisseur, collez la clé API et cliquez sur Se connecter.',
    openaiNote:
      'Ce fournisseur est expérimental et n\'a pas été entièrement testé. Certaines fonctionnalités (mode Surveillance, mode interactif, etc.) peuvent ne pas fonctionner comme prévu. Veuillez signaler tout problème rencontré.',
    troubleshootHeading: 'Si la connexion échoue',
    troubleshootGemini:
      '<0>Gemini :</0> une page « Accès bloqué » / « l\'application n\'a pas terminé la validation » signifie que votre compte Google ne figure pas dans les <1>Utilisateurs test</1> de l\'écran de consentement OAuth. Une tentative de connexion expire aussi au bout de 5 minutes — relancez-la simplement.',
    troubleshootVertex:
      '<0>Vertex AI :</0> les erreurs de permission (403) signifient généralement que la Vertex AI API n\'est pas activée ou que le rôle <1>Utilisateur Vertex AI</1> est manquant. Si l\'ADC a expiré, relancez <2>gcloud auth application-default login</2>.',
    troubleshootKeys:
      '<0>OpenAI / Anthropic :</0> 401 signifie que la clé est invalide ou révoquée ; 429 signifie généralement qu\'il n\'y a plus de crédits ou qu\'une limitation de débit s\'applique.',
    credentialsNote:
      'Tous les identifiants sont chiffrés avec Windows DPAPI et stockés localement — ils ne sont jamais transmis hors de votre machine, sauf au fournisseur d\'IA concerné.',
  },

  customizing: {
    summary: 'Personnaliser les commandes d\'IA et les personas',
    customPersonas:
      '<0>Personas personnalisés :</0> dans <1>Paramètres → IA → Personas</1>, créez des personas avec des prompts système personnalisés. Le persona choisi est appliqué comme instruction système initiale pour chaque nouvelle session de chat IA.',
    proactiveInvestigation:
      '<0>Investigation proactive :</0> l\'IA suggère automatiquement des commandes de terminal lorsqu\'elle a besoin de plus d\'informations pour répondre à votre demande, et peut capturer les résultats pour une analyse continue en mode Surveillance.',
  },

  themes: {
    summary: 'Thèmes et apparence',
    builtIn:
      'Basculez entre les thèmes intégrés (<0>Dark</0>, <1>Medium</1>, <2>Light</2>) dans <3>Paramètres → Apparence → Thème</3>.',
    customThemes:
      '<0>Thèmes personnalisés :</0> cliquez sur <1>« + Créer un thème personnalisé »</1> pour ouvrir l\'éditeur de thème. Ajustez n\'importe quelle variable de couleur et enregistrez sous un nom personnalisé. Les thèmes personnalisés peuvent être modifiés ou supprimés à tout moment.',
    providerColors:
      '<0>Couleurs des fournisseurs d\'IA :</0> l\'éditeur de thème comprend une section <1>Fournisseurs d\'IA</1> pour personnaliser les couleurs de marque utilisées par les icônes Gemini, OpenAI, Anthropic et Vertex AI.',
    futuristic:
      '<0>Effets futuristes :</0> la section <1>Effets futuristes</1> de l\'éditeur de thème ajoute une lueur néon optionnelle sur les volets actifs et les icônes de la barre latérale, un flou d\'arrière-plan glassmorphisme sur les fenêtres modales, et une épaisseur de trait d\'icône configurable.',
    unusedPane:
      '<0>Arrière-plan des volets inutilisés :</0> dans <1>Paramètres → Apparence</1>, choisissez une couleur unie ou une image personnalisée à afficher dans les volets de grille vides.',
    language:
      '<0>Langue de l\'interface :</0> changez la langue de l\'interface dans <1>Paramètres → Général → Langue d\'affichage</1>. HoTTY est disponible en English, 日本語, 简体中文, 繁體中文, 한국어, Русский, Español et Français — le changement s\'applique instantanément. (La langue de réponse de l\'IA suit ce réglage par défaut ; vous pouvez la remplacer dans les paramètres du panneau de chat IA.)',
  },
};
