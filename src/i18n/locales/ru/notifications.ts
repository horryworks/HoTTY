// Уведомления и оверлеи — временный интерфейс уровня приложения (всплывающие
// сообщения об ошибках, оверлей подключения, баннер обновления, экран сбоя).
// Источник истины — английский.
export const notifications = {
  enablePassword: {
    notSaved: "Для этого хоста не сохранён пароль enable.",
    decryptFailed: "Не удалось расшифровать сохранённый пароль enable.",
  },
  error: {
    dismiss: 'Закрыть уведомление об ошибке',
  },
  connecting: {
    label: 'Подключение к',
  },
  update: {
    titleAvailable: 'Доступна новая версия: v{{version}}',
    prereleaseSuffix: ' (предварительный выпуск)',
    running: 'У вас установлена версия v{{version}}',
    viewRelease: 'Сменить версию',
    dismiss: 'Закрыть',
    dismissAria: 'Закрыть уведомление об обновлении',
  },
  // Toast text for logError() call sites. logError pushes into the error
  // notification store, so every literal handed to it is user-facing UI and
  // must be a key here rather than an inline string.
  errors: {
    aiChatSendFailed: 'Не удалось отправить запрос ИИ',
    aiChatLogDisabled: 'Ведение журнала чата с ИИ отключено',
    aiCredentialEncrypt: 'Не удалось зашифровать учётные данные ИИ',
    aiSignInStart: 'Не удалось начать вход в ИИ',
    aiLogout: 'Не удалось выйти из ИИ',
    aiAutoAuth: 'Не удалось выполнить автоматический вход в ИИ',
    aiAuthListener: 'Не удалось получить результаты входа',
    aiLogoutListener: 'Не удалось получить события выхода',
    aiResponseListener: 'Не удалось получить ответы ИИ',
    iapVmPromptListen: 'Не удалось получить запросы на запуск ВМ',
    iapVmPromptRespond: 'Не удалось ответить на запрос о запуске ВМ',
    sshHostKeyListen: 'Не удалось получить запросы ключа хоста SSH',
    browserPaneCreate: 'Не удалось открыть панель веб-браузера',
    browserNavigate: 'Панели веб-браузера не удалось открыть страницу',
    browserClearData: 'Не удалось очистить данные просмотра',
    trafficSettingsRestore: 'Не удалось восстановить настройки панели трафика',
    trafficListener: 'Не удалось получить события трафика',
    pingMonitorListener: 'Не удалось получить события монитора ping',
    fileServerListener: 'Не удалось получить события файлового сервера',
    credentialBatch: 'Не удалось обработать учётные данные {{label}}',
    hostTreeEncrypt: 'Не удалось зашифровать учётные данные — дерево хостов не сохранено',
    credentialMigration: 'Не удалось перенести учётные данные',
    credentialPreload: 'Не удалось расшифровать учётные данные в фоновом режиме',
    credentialSetEncrypt: 'Не удалось зашифровать набор учётных данных — он не сохранён',
    sessionLoggingUpdate: 'Не удалось обновить журнал сеанса',
    sessionListener: 'Не удалось получить события сеанса',
    clipboardCopy: 'Не удалось скопировать выделенное',
    aiWindowHandoverTimedOut: 'Не удалось переместить чат ИИ в другое окно — он остаётся здесь.',
    aiWindowMoveBlocked: 'Чат ИИ занят (идёт ответ, команда или подтверждение). Переместите его, когда он освободится.',
    aiWindowOpenFailed: 'Не удалось открыть окно чата ИИ',
    aiWindowPopInFailed: 'Не удалось вернуть чат ИИ в окно',
    aiWindowOpenAsTabFailed: 'Не удалось открыть этот терминал как вкладку',
  },
  errorBoundary: {
    title: 'Что-то пошло не так',
    reload: 'Перезагрузить',
    dismiss: 'Закрыть',
  },
};
