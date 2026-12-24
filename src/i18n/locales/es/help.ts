// Modal de ayuda y documentación. Esta es la superficie con más texto de la app,
// por lo que la mayoría de los valores llevan marcado en línea y se renderizan mediante
// <Trans> con marcadores de componentes indexados (<0>, <1>, …). Las TECLAS de atajo
// (p. ej. "Ctrl + N") permanecen literales en el componente; solo sus descripciones viven
// aquí. Los identificadores de código, fragmentos de comandos, rutas de archivos, URL,
// regex y nombres de protocolos/productos (SSH, Telnet, WSL, GCP, IAP, gcloud) NO se traducen.
export const help = {
  title: 'Ayuda y documentación',

  shortcuts: {
    summary: 'Atajos',
    newWindow: 'Nueva ventana',
    focusNext: 'Enfocar el panel siguiente',
    focusPrev: 'Enfocar el panel anterior',
    closeTab: 'Cerrar la pestaña actual',
    clearOrSigint: 'Limpiar selección / Enviar SIGINT',
    paste: 'Pegar en el terminal (con comprobación de seguridad)',
    sendEnablePassword: "Enviar la contraseña de enable guardada del host",
    findInLog: 'Buscar en el registro abierto (panel Visor de registros)',
    filterHosts: 'Filtrar el árbol de hosts (diálogo Nueva sesión)',
    closeModal: 'Cerrar modal / diálogo',
  },

  gettingStarted: {
    summary: 'Primeros pasos',
    openDialog:
      'Haga clic en <1>+ Nueva sesión</1> al final de la lista de pestañas y elija SSH o Telnet para abrir el diálogo de conexión. Puede gestionar sus hosts y carpetas en el árbol de hosts.',
    doubleClick:
      '<0>Doble clic:</0> haga doble clic en un host del árbol para conectarse inmediatamente. Haga doble clic en una carpeta —o clic en la flecha de su izquierda— para abrirla y cerrarla; un solo clic solo la selecciona.',
    hostFilter:
      '<0>Filtro:</0> Escribe en el cuadro situado sobre el árbol de hosts para acotarlo por nombre de carpeta, nombre de host o dirección. <1>Ctrl + F</1> lleva el foco al cuadro. Enter selecciona la primera coincidencia; Escape borra el texto. Las coincidencias dentro de una carpeta contraída se muestran, y al borrar el filtro las carpetas vuelven a como estaban.',
    supportedTypes: '<0>Tipos de conexión admitidos:</0>',
    typeSsh:
      '<0>SSH</0> — Shell remoto cifrado (autenticación por contraseña o clave)',
    typeTelnet:
      '<0>Telnet</0> — Shell remoto sin cifrar para dispositivos heredados',
    typeSerial:
      '<0>Serie</0> — Conexión directa por puerto COM (routers, dispositivos integrados, etc.)',
    typeWsl: '<0>WSL</0> — Distribuciones del Subsistema de Windows para Linux',
    typeLocal: '<0>Local</0> — Shell local (CMD o PowerShell)',
    typeGitBash:
      '<0>Git Bash</0> — Shell de inicio de sesión interactivo de Git Bash (detectado automáticamente)',
    jumpbox:
      '<0>Jumpbox (host de bastión):</0> las conexiones SSH y Telnet se pueden enrutar a través de un jumpbox. Marque cualquier host SSH como jumpbox en el árbol de hosts y luego selecciónelo como host "vía" al editar un host de destino.',
    gcpIap:
      '<0>Google Cloud IAP:</0> conéctese a VMs de Google Compute Engine mediante Identity-Aware Proxy sin exponer las VMs a la red pública. Elija <1>GCP</1> en el menú Nueva sesión para examinar todas sus instancias de GCE en cada proyecto al que tenga acceso — agrupadas por proyecto, con estado en vivo (🟢 RUNNING / 🔴 detenida / 🟡 en transición) — y luego haga doble clic en una instancia para conectarse. El panel también tiene botones para <2>iniciar</2> o <3>detener</3> una instancia directamente, y una acción de <4>Actualizar</4> para volver a consultar sus proyectos e instancias. Un <5>cuadro de búsqueda</5> filtra la lista por nombre de proyecto o instancia mientras escribe. La última lista conocida se muestra <6>al instante al iniciar</6> y se revalida en segundo plano, para que no tenga que esperar a una consulta completa cada vez que se abre el panel. Si hace doble clic en una VM detenida, HoTTY pregunta antes de iniciarla (o la inicia automáticamente cuando está configurado en un host IAP guardado). <7>No se requiere nombre de usuario, contraseña ni clave privada de SSH</7> — HoTTY delega la conexión en <8>gcloud compute ssh --tunnel-through-iap</8>, que gestiona el túnel IAP, el mapeo de OS Login, la generación automática de claves SSH (<9>~/.ssh/google_compute_engine</9>), el registro de claves y la autenticación en su nombre. Requiere el Google Cloud SDK y un <10>gcloud auth login</10> completado.',
    gcpSshUser:
      '<0>Usuario SSH (normalmente en blanco):</0> HoTTY determina con qué cuenta de Linux iniciar sesión consultando a gcloud, así que el campo <1>SSH user</1> del diálogo GCP normalmente se deja vacío. Rellénalo solo si una VM acepta una cuenta distinta de la detectada: la conexión falla entonces con <2>Permission denied (publickey)</2> y el error indica la cuenta que se intentó. En un equipo cuya clave SSH nunca se registró, HoTTY ahora la inscribe automáticamente en los metadatos de la instancia (o del proyecto) en la primera conexión, por lo que ya no necesitas ejecutar <3>gcloud compute ssh &lt;instance&gt; --tunnel-through-iap</3> a mano.',
    gcpFiltering:
      '<0>Filtrado consciente del acceso de GCP:</0> el panel de GCP comprueba <1>iap.tunnelInstances.accessViaIAP</1> a nivel de proyecto e instancia (mediante <2>gcloud projects test-iam-permissions</2>) y oculta las VMs para las que no tiene permiso de túnel IAP. Un botón contador 🔒 en el encabezado del panel le permite volver a mostrar las instancias ocultas; las instancias sin permiso de OS Login siguen mostrándose pero muestran un glifo de advertencia 🔑 porque SSH puede funcionar igualmente mediante una clave de metadatos. Cuando la propia comprobación de IAM falla (corte de red, proyecto eliminado), las instancias permanecen visibles para que las VMs accesibles nunca se oculten por accidente.',
    updateNotifications:
      '<0>Notificaciones de actualización:</0> Al iniciarse, HoTTY consulta el feed de versiones de GitHub y muestra una notificación descartable cuando hay una versión más reciente. Se incluyen las versiones preliminares, por lo que una beta recibe aviso tanto de betas más nuevas como de la versión estable que la sustituye. La notificación abre Ajustes → Versiones, donde se aplica la actualización.',
    versionSwitching:
      '<0>Cambiar de versión:</0> Ajustes → Versiones enumera todas las versiones publicadas con sus notas e instala la que elijas, hacia una compilación más nueva o de vuelta a una anterior. HoTTY descarga el instalador por su cuenta, lo coteja con la suma de comprobación que GitHub publicó para ese archivo y lo inicia al salir HoTTY, de modo que nada esté en ejecución mientras se reemplazan los archivos. Volver atrás conserva tus hosts, temas y credenciales guardadas; los ajustes añadidos por una versión más nueva se ignoran, no se eliminan. Una versión para la que GitHub no publicó suma de comprobación aparece en la lista pero no se puede instalar.',
    connectionStatus:
      '<0>Estado de la conexión:</0> se muestra una superposición de Conexión mientras se establece el transporte. Las sesiones SSH y Telnet expiran tras un intervalo configurable (predeterminado 5 segundos) — consulte <1>Configuración → Protocolos</1>. Los fallos de conexión aparecen como notificaciones descartables con etiquetas cortas y claras — <2>Conexión rechazada</2>, <3>Host no encontrado</3>, <4>Tiempo de conexión agotado (15s)</4>, <5>No hay algoritmo kex común con el servidor</5>, <6>Frase de contraseña incorrecta para la clave privada</6>, etc. — en lugar del texto de error sin procesar de la biblioteca. Los fallos en un salto de jumpbox se etiquetan claramente como <7>Jumpbox: …</7> para que pueda saber qué salto falló.',
    sshAlgorithms:
      '<0>Algoritmos de SSH:</0> active qué algoritmos de intercambio de claves, cifrado, MAC y clave de host se ofrecen durante el protocolo de enlace SSH en <1>Configuración → Protocolos → Algoritmos de SSH</1>. Los valores predeterminados modernos como <2>curve25519-sha256</2> y <3>diffie-hellman-group14-sha256</3> están activados de fábrica. Las opciones heredadas de SHA-1 (<4>diffie-hellman-group14-sha1</4>, <5>3des-cbc</5>, <6>ssh-dss</6>, etc.) siguen disponibles para dispositivos más antiguos (p. ej. Cisco Catalyst 3650 / IOS antiguo) que no negocian algoritmos modernos. Activar <7>diffie-hellman-group-exchange-sha1</7> muestra un mensaje de confirmación porque SHA-1 se considera roto — use un KEX más sólido siempre que sea posible.',
    algorithmsMerge:
      'Al actualizar, cualquier algoritmo recién añadido en una versión se fusiona con su configuración guardada para que no tenga que optar manualmente por las mejoras de seguridad.',
  },

  hostTree: {
    summary: 'Organizar el árbol de hosts',
    dragDrop:
      '<0>Arrastrar y soltar:</0> puede reordenar hosts y carpetas arrastrándolos en el diálogo "Nueva sesión".',
    exportImportPrefix: '<0>Exportar e importar:</0> use los iconos de',
    exportLabel: '<0>Exportar</0>',
    importLabel: '<0>Importar</0>',
    exportImportSuffix:
      'en la parte superior derecha del panel de hosts para hacer copias de seguridad o cargar sus configuraciones. Para pasar a otro PC, deje marcada la opción de incluir usuarios y contraseñas (la contraseña de exportación necesita entonces 8 caracteres); desmárquela para compartir una lista de hosts sin credenciales.',
    management:
      '<0>Gestión:</0> use los iconos de acción junto a los elementos para añadir carpetas, añadir nuevos hosts, editar la configuración o eliminar entradas.',
    showPassword:
      '<0>Mostrar contraseña:</0> use el botón de visibilidad de la contraseña para revelar las contraseñas guardadas en el árbol de hosts cuando sea necesario.',
    newConnection:
      '<0>🆕 Entrada de Nueva conexión:</0> la fila superior del árbol de hosts inicia una conexión nueva — limpia el formulario de protocolo a la derecha del diálogo para que pueda marcar un host ad hoc sin tener que deseleccionar primero uno guardado.',
    saveAdHoc:
      '<0>Guardar una sesión ad hoc en el árbol de hosts:</0> después de conectarse mediante <1>Nueva conexión</1>, haga clic con el botón derecho en la pestaña de la sesión y elija <2>Guardar en el árbol de hosts…</2> para conservar la conexión para más tarde. Se admiten sesiones SSH y Telnet (se conservan la ruta de la clave privada y la frase de contraseña). En el diálogo de guardado, las carpetas del árbol de hosts se muestran como una vista de árbol para que pueda elegir la carpeta de destino directamente, y <3>+ Nueva carpeta</3> crea una carpeta bajo la seleccionada actualmente — anidable tan profundamente como desee.',
    openAll:
      '<0>Abrir todo en una carpeta:</0> Haz clic derecho en una carpeta del árbol de hosts y elige <1>Abrir todo</1> para conectarte a todos los hosts que contiene a la vez, incluidos los de las subcarpetas. Si la carpeta tiene 5 o más hosts, se te pide confirmación primero.',
    netbox:
      '<0>Sincronizar carpetas desde NetBox:</0> En <1>Ajustes, NetBox</1> introduce la dirección de tu NetBox y un token de API, y HoTTY reflejará sus Regions y Sites en una carpeta llamada <2>NetBox</2> al final del árbol. Solo lee; nunca escribe nada de vuelta. Pulsa el botón de flechas circulares en la barra del árbol de hosts para sincronizar, o deja que se ejecute una vez cada arranque. Las carpetas de sitio se nombran "código nombre del sitio"; qué campo de NetBox contiene el código lo eliges tú, porque varía según la organización.',
    netboxOwnership:
      '<0>Qué gestiona la sincronización:</0> Los nombres y la disposición dentro de la carpeta NetBox pertenecen a NetBox y se reescriben en cada sincronización, así que esas carpetas no pueden renombrarse aquí. Los hosts que añadas dentro de una carpeta de sitio nunca se tocan. Nunca se borra nada: una carpeta que desaparece de NetBox se marca como "no está en NetBox" y se conserva, porque puede contener hosts añadidos por ti. Si sacas una carpeta de la carpeta NetBox, la sincronización deja de reubicarla: solo mantiene el nombre al día.',
    netboxPlacement:
      '<0>Clasificar hosts en carpetas por rango de IP:</0> Cuando la sincronización lee los prefijos, cada carpeta de NetBox recuerda los rangos de IP registrados en ella. Escriba una dirección en el formulario de Nueva sesión y HoTTY indicará la carpeta que la contiene y la preseleccionará. Para ordenar los hosts que ya tiene, haga clic derecho en una carpeta (o en el fondo del árbol) y elija <1>Ordenar por rango de IP…</1>: se muestra exactamente qué se movería, qué ya está bien y qué no coincide con ninguna carpeta o con más de una. Nada se mueve hasta que pulse el botón, y lo que desmarque se queda donde está. Cuando dos carpetas reclaman el mismo rango, HoTTY no elige: deja esos hosts intactos y lo indica. También se puede mover un solo host: su menú contextual nombra la carpeta de destino, o explica por qué no se moverá — ninguna carpeta cubre la dirección, más de una la cubre, o no es una dirección. La ordenación de todo el árbol también tiene ahora un botón en Ajustes, NetBox, que es donde se busca.',
    credentialSets:
      '<0>Conjuntos de credenciales:</0> Guarde un usuario, una contraseña y una contraseña de enable una sola vez en <1>Configuración, Credenciales</1> y elija el conjunto en el campo <2>Credenciales</2> del host en lugar de escribirlos en cada host. Al cambiar el conjunto, todos los hosts que lo usan inician sesión con los nuevos valores. Ctrl+Shift+E envía la contraseña de enable del conjunto. Eliminar un conjunto deja a sus hosts sin inicio de sesión guardado; la confirmación indica cuántos. Un host cuyo conjunto ya no existe no se conecta hasta que elija otro. Al exportar hosts se incluyen los conjuntos que usan.',
    sshKeys:
      '<0>Claves SSH:</0> <1>Ajustes, Claves SSH</1> genera un par de claves y gestiona las que ya están en su carpeta <2>.ssh</2>. Elija Ed25519 salvo que un dispositivo requiera otra cosa. Las claves se escriben como archivos OpenSSH normales, así que PuTTY, WinSCP y el comando <3>ssh</3> también las leen, y cada clave nueva queda restringida para que solo su cuenta pueda abrirla. Cada fila permite copiar la clave pública, guardarla en un archivo o mostrar la línea que hay que pegar en <4>authorized_keys</4> del servidor. Aquí solo se pueden borrar las claves creadas por HoTTY. La misma fila de clave aparece en el formulario de conexión y en el formulario de añadir host del árbol de hosts: ambos muestran esta lista y pueden generar una clave nueva sin salir del formulario.',
  },

  layout: {
    summary: 'Dominar el diseño',
    flexibleTabs:
      '<0>Pestañas flexibles:</0> arrastre una pestaña a un panel o a una barra lateral para mostrarla allí, sobre una pestaña en pantalla para ocupar su panel, o al grupo «Ocultas» para apartarla sin cerrarla. Las pestañas ocultas se reordenan arrastrándolas, y un clic central cierra cualquier pestaña. Arrastre la cabecera de un panel sobre otro panel para intercambiarlos.',
    dock:
      '<0>El dock:</0> la columna de iconos y la lista de pestañas se mueven juntas. Colóquelas en cualquier borde de la ventana con los cuatro botones sobre las pestañas o arrastrando el asa que tienen al lado; <1>Ajustes → Apariencia → Posición del dock</1> hace lo mismo. Una pestaña en pantalla lleva el número de su panel, y el mismo número aparece en la esquina de ese panel. Una pestaña oculta muestra a qué está conectada o, en amarillo, la última línea de salida que llegó mientras estaba oculta. En el borde superior o inferior, las pestañas ocultas que no caben se agrupan en un botón.',
    resizing:
      '<0>Redimensionar:</0> redimensione todo arrastrando los divisores o el <1>punto de intersección 2D</1> (donde se encuentran 4 paneles).',
    emptyPaneHints:
      '<0>Sugerencias de paneles vacíos:</0> los paneles vacíos (celdas de cuadrícula y barras laterales) muestran su número de panel y un mensaje "Soltar pestaña aquí" para que sepa dónde soltar una pestaña.',
    lineWrap:
      '<0>Alternar ajuste de línea:</0> desactive <1>Configuración → Apariencia → Ajuste de línea</1> para activar una barra de desplazamiento horizontal en los paneles del terminal. La vista se desplaza automáticamente para mantener el cursor a la vista mientras escribe más allá del borde derecho, y vuelve a la columna 0 al pulsar Enter. La barra de desplazamiento vertical permanece anclada al borde derecho del panel independientemente de la posición de desplazamiento horizontal.',
    fixedTerminalSize:
      '<0>Tamaño de terminal fijo:</0> algunos dispositivos de red (p. ej. Huawei USG/VRP) fijan el ancho de su terminal al iniciar sesión e ignoran los cambios de tamaño posteriores, por lo que editar un comando recuperado que se ajusta a varias líneas se desincroniza. <1>Configuración → General → Terminal → Tamaño de terminal fijo</1> ancla la cuadrícula al ancho negociado en la conexión. <2>Automático</2> solo lo aplica a los dispositivos que HoTTY reconoce por la identificación SSH; también puede forzarlo globalmente, por conexión en el formulario de conexión, o solo para la pestaña actual desde su menú contextual. Un terminal anclado muestra una banda tintada cuando el panel es más ancho que la cuadrícula, y se desplaza horizontalmente cuando es más estrecho.',
    multiWindow:
      '<0>Múltiples ventanas:</0> abra otra ventana con el botón <1>Nueva ventana</1> del dock o con <2>Ctrl + Shift + N</2>: al iniciar HoTTY de nuevo también se abre una ventana nueva en el mismo proceso. Cada ventana mantiene sus propios paneles y sesiones de terminal, mientras que sus ajustes, tema y árbol de hosts se comparten y sincronizan entre todas las ventanas.',
  },

  copyPaste: {
    summary: 'Copiar y pegar',
    copy:
      '<0>Copiar:</0> simplemente seleccione texto en el terminal. El contenido se copia automáticamente al portapapeles al seleccionarlo.',
    paste:
      '<0>Pegar:</0> haga clic con el botón derecho en cualquier parte del terminal o use <1>Ctrl + V</1>.',
    safety:
      '<0>Comprobación de seguridad:</0> aparecerá un diálogo de <1>Confirmación de pegado</1> si intenta pegar varias líneas. Esto evita la ejecución accidental de comandos peligrosos.',
  },

  logging: {
    summary: 'Registro de sesiones y Visor de registros',
    sessionLogging:
      '<0>Registro de sesiones:</0> active el registro automático en <1>Configuración → General</1>. Toda la salida del terminal se guarda como archivos <2>.log</2> con marca de tiempo en la carpeta que especifique.',
    folderApproval:
      '<0>Aprobación de carpeta:</0> la primera vez que HoTTY usa una carpeta de registros — ya sea que inicie una sesión, active el registro o abra el Visor de registros — un diálogo de confirmación nativo le pide que apruebe esa carpeta. Elegir una carpeta mediante el botón <1>Examinar...</1> la aprueba automáticamente. Las aprobaciones persisten entre inicios de la aplicación (guardadas en <2>%APPDATA%\\com.hotty.terminal\\approved_log_dirs.json</2>), por lo que solo verá el diálogo una vez por carpeta. El mecanismo existe para que una ruta escrita o importada no pueda otorgar silenciosamente acceso al registro.',
    logViewer:
      '<0>Visor de registros:</0> abra <1>Nueva sesión → Visor de registros</1> al final de la lista de pestañas para un panel dedicado a explorar registros. Los archivos se agrupan por día bajo el dispositivo del que proceden, con un punto rojo en el que aún se está escribiendo. Pulse el nombre de la carpeta arriba para abrir otra carpeta. Un archivo que aún se está escribiendo se abre siguiendo el final, de modo que las líneas nuevas aparecen a la vista; desplácese hacia arriba para detenerlo.',
    fileTypes:
      "<0>Tipos de archivo:</0> Un registro de sesión se abre como texto plano, y también un archivo Markdown (<1>.md</1>). Un registro de Ping Monitor (<2>.csv</2>) se abre como tabla; el selector junto al nombre del archivo lo devuelve al texto sin formato. La búsqueda funciona igual en todas las vistas.",
    pingCsv:
      '<0>CSV del Monitor de ping:</0> el Monitor de ping guarda sus resultados en la misma carpeta de registro configurada en <1>Configuración → General</1>, así que sus archivos aparecen en el Visor de registros junto a sus registros de sesión. Pulse <2>Grabar CSV</2> para empezar un archivo; si aún no hay carpeta configurada, se abre Configuración.',
    search:
      '<0>Búsqueda:</0> use la barra de búsqueda dentro del Visor de registros para encontrar texto, y elija Líneas coincidentes para ver solo las líneas que coinciden. Active el botón <1>.*</1> para alternar entre búsqueda de texto plano y de expresiones regulares.',
  },

  fileServer: {
    summary:
      'Servidor de archivos (TFTP / SFTP)',
    intro:
      'Abre el panel Servidor de archivos con <0><1></1> Nueva sesión</0> → <2>"File Server"</2>. Elige una carpeta para compartir y activa TFTP y/o SFTP con sus interruptores para que los dispositivos de red (p. ej. Cisco) puedan descargar o subir firmware por la LAN. La parte superior del panel muestra la dirección que deben usar los dispositivos, y cada servidor en marcha muestra qué escribir en el dispositivo, con un botón para copiar.',
    serve:
      '<0>Carpeta compartida:</0> Pulsa el botón de carpeta de arriba para elegirla. Solo se puede acceder a los archivos que contiene; se bloquean el path traversal y las salidas mediante enlaces simbólicos.',
    tftp:
      '<0>TFTP:</0> UDP (puerto 69 por defecto). El método clásico para cargar firmware en Cisco IOS con <1>copy tftp: flash:</1>. Solo descarga por defecto; elige <2>Aceptar subidas</2> para transferencias dispositivo→PC.',
    sftp:
      '<0>SFTP:</0> Basado en SSH (puerto 2222 por defecto) con autenticación por usuario/contraseña. La clave de host se genera automáticamente y se guarda cifrada.',
    firewall:
      '<0>Firewall de Windows:</0> Cada servidor comprueba el firewall antes de iniciarlo. Si el tráfico entrante está bloqueado, lo indica y ofrece <1>Permitir a través del firewall</1> (un clic, requiere administrador).',
    security:
      '<0>Seguridad:</0> Un servidor en marcha expone la carpeta elegida a tu red local. Comparte solo archivos de confianza y mantén las subidas desactivadas salvo que las necesites; el panel te avisa mientras un servidor en marcha acepta subidas.',
  },

  whois: {
    summary: 'Búsqueda Whois',
    intro:
      'Abre el panel desde <0><1></1> Nueva sesión</0> → <2>«Búsqueda Whois»</2>. Introduce una dirección IP, un dominio o un número AS para ver quién es el titular y dónde denunciar abusos. También sirve una URL o una dirección de correo.',
    sources:
      '<0>A quién consulta:</0> Al registro competente, por RDAP (HTTPS). Dominios como .jp, .io y .de usan el WHOIS clásico en el puerto TCP 43. El AS que anuncia una dirección se obtiene de RIPEstat.',
    privacy:
      '<0>Qué se envía:</0> Lo que buscas se envía a esos servicios, solo al pulsar Buscar. Las direcciones privadas y los nombres como nas.local se responden en este PC y nunca se envían. Un nombre de host bajo un dominio público se envía tal cual.',
    enable:
      '<0>Activar / desactivar:</0> El panel se puede desactivar en <1>Ajustes → Funciones</1>.',
  },
  interfaceTraffic: {
    summary: 'Tráfico de interfaces (SNMP)',
    intro:
      'Abre el panel Tráfico de interfaces con <0><1></1> Nueva sesión</0> → <2>«Interface Traffic»</2>. Consulta un dispositivo de red por SNMP y muestra el rendimiento por interfaz en tiempo real junto a tus terminales.',
    connect:
      '<0>Conexión:</0> Introduce el host o la dirección IP del dispositivo, elige <1>v2c</1> (cadena de comunidad) o <2>v3</2> (nombre de usuario y nivel de seguridad) y pulsa Conectar y monitorizar. Los dispositivos usados antes aparecen sobre el formulario; pulsa uno para rellenarlo.',
    monitoring:
      '<0>Durante la monitorización:</0> El formulario se pliega en una línea con el nombre del dispositivo, el intervalo y Detener. <1>Cambiar</1> detiene y vuelve al formulario. Las tasas aparecen desde el segundo sondeo, ya que el primero fija la referencia; la tabla muestra la cuenta atrás hasta entonces.',
    columns:
      '<0>Columnas:</0> Recepción y envío muestran una barra de uso, la tasa y un gráfico de los sondeos recientes; pasa el ratón por encima para ver <1>%</1> y <2>pps</2>. Los errores y descartes solo aparecen cuando aumentaron desde el último sondeo. Haz clic en una fila para ver un gráfico más grande, en una columna para ordenar, y deja <3>Solo en uso</3> activado para ocultar las interfaces caídas.',
    v3:
      '<0>Seguridad SNMP v3:</0> Se admiten <1>noAuthNoPriv</1>, <2>authNoPriv</2> (autenticación MD5/SHA) y <3>authPriv</3> (añade privacidad DES/AES), con un nombre de contexto opcional. noAuthNoPriv envía todo sin autenticar y en claro.',
    counters:
      '<0>Contadores de 64 bits:</0> Se usan cuando el dispositivo ofrece <1>ifXTable</1>. Los dispositivos que solo tienen contadores de 32 bits siguen funcionando, pero el panel lo indica: esos contadores se desbordan en unos 34 segundos en un enlace de 1 Gbps saturado.',
    remember:
      '<0>Dispositivos guardados:</0> Un dispositivo que escribe se guarda en la lista Usados antes, compartida por todos los paneles, sin sus contraseñas; × lo olvida. Para conservar una comunidad o una contraseña v3, configúrela en el host del árbol de hosts (selecciónelo y marque <1>SNMP</1> en su formulario) o en un conjunto de credenciales que compartan varios hosts; luego elija el host en Árbol de hosts. El inicio de sesión se cifra con Windows DPAPI y viaja con las exportaciones del árbol de hosts.',
    enable:
      '<0>Activar / desactivar:</0> El panel se puede desactivar en <1>Ajustes → Funciones</1>.',
  },

  mcp: {
    summary: "Apps de IA (MCP)",
    body:
      "Active Ajustes → MCP → Permitir el control desde apps de IA, elija su app (Claude Desktop, Claude Code, VS Code, Cursor, Gemini CLI, Codex), pulse Copiar configuración y péguela en la configuración MCP de esa app (en Claude Desktop: Settings → Developer → Edit Config); luego reinicie la app. Podrá listar sus pestañas, leer sus pantallas y registros y consultar los hosts guardados. También puede abrir en una pestaña nueva un host guardado o un shell de este PC (PowerShell, Símbolo del sistema, WSL, Git Bash). Cada comando, tecla (salvo Ctrl+C), conexión o cierre muestra antes en HoTTY un diálogo de aprobación con el nombre de la app; si lo rechaza o no responde en dos minutos, no se ejecuta nada. Las contraseñas y claves nunca están a su alcance. Lo que la app lee se envía al servicio de IA que use esa app. Mientras una app está conectada, el dock muestra un icono de enchufe. Si la app da un motivo, el diálogo lo muestra bajo su nombre; es lo que dice la propia app. Un comando devuelve su salida cuando vuelve el prompt. También puede iniciar y detener el Ping Monitor y el Interface Traffic y leer sus resultados; al iniciar pide su aprobación, y la comunidad SNMP nunca sale de HoTTY.",
  },

  themes: {
    summary: 'Temas y apariencia',
    builtIn:
      'Cambie entre los temas integrados (<0>Oscuro</0>, <1>Medio</1>, <2>Claro</2>) en <3>Configuración → Apariencia → Tema</3>.',
    customThemes:
      '<0>Temas personalizados:</0> haga clic en <1>"+ Crear tema personalizado"</1> para abrir el editor de temas. Ajuste cualquier variable de color y guárdela con un nombre personalizado. Los temas personalizados se pueden editar o eliminar en cualquier momento.',
    futuristic:
      '<0>Efectos futuristas:</0> la sección <1>Efectos futuristas</1> del editor de temas añade un brillo neón opcional en los paneles activos y los iconos de la barra lateral, desenfoque de fondo con glassmorfismo en los modales y un ancho de trazo de iconos configurable.',
    unusedPane:
      '<0>Fondo del panel sin usar:</0> en <1>Configuración → Apariencia</1>, elija un color sólido o una imagen personalizada para mostrar en los paneles de cuadrícula vacíos.',
    language:
      '<0>Idioma de la interfaz:</0> cambie el idioma de la interfaz en <1>Configuración → General → Idioma de la interfaz</1>. HoTTY está disponible en English, 日本語, 简体中文, 繁體中文, 한국어, Русский, Español y Français; el cambio se aplica al instante.',
  },
};
