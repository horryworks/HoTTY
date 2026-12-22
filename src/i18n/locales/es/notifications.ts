// Notificaciones y superposiciones — UI transitoria a nivel de aplicación (avisos de
// error, superposición de conexión, banner de actualización, pantalla de fallo).
export const notifications = {
  enablePassword: {
    notSaved: "Este host no tiene una contraseña de enable guardada.",
    decryptFailed: "No se pudo descifrar la contraseña de enable guardada.",
  },
  error: {
    dismiss: 'Descartar notificación de error',
  },
  connecting: {
    label: 'Conectando a',
  },
  update: {
    titleAvailable: 'Nueva versión disponible: v{{version}}',
    prereleaseSuffix: ' (versión preliminar)',
    running: 'Está ejecutando la v{{version}}',
    viewRelease: 'Cambiar de versión',
    dismiss: 'Descartar',
    dismissAria: 'Descartar notificación de actualización',
  },
  // Toast text for logError() call sites. logError pushes into the error
  // notification store, so every literal handed to it is user-facing UI and
  // must be a key here rather than an inline string.
  errors: {
    iapVmPromptListen: 'No se pudieron recibir los avisos de inicio de VM',
    iapVmPromptRespond: 'No se pudo responder al aviso de inicio de VM',
    sshHostKeyListen: 'No se pudieron recibir los avisos de clave de host SSH',
    trafficSettingsRestore: 'No se pudo restaurar la configuración del panel de tráfico',
    trafficListener: 'No se pudieron recibir los eventos de tráfico',
    pingMonitorListener: 'No se pudieron recibir los eventos del monitor de ping',
    fileServerListener: 'No se pudieron recibir los eventos del servidor de archivos',
    credentialBatch: 'No se pudieron procesar las credenciales de {{label}}',
    hostTreeEncrypt: 'No se pudieron cifrar las credenciales: el árbol de hosts no se guardó',
    credentialMigration: 'Error en la migración de credenciales',
    credentialPreload: 'Error al descifrar las credenciales en segundo plano',
    credentialSetEncrypt: 'No se pudo cifrar el conjunto de credenciales: no se guardó',
    sessionLoggingUpdate: 'No se pudo actualizar el registro de la sesión',
    sessionListener: 'No se pudieron recibir los eventos de sesión',
    clipboardCopy: 'No se pudo copiar la selección',
    unencodable: 'No enviado: el texto tiene un carácter que {{encoding}} no puede representar',
  },
  errorBoundary: {
    title: 'Algo salió mal',
    reload: 'Recargar',
    dismiss: 'Descartar',
  },
};
