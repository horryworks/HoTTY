// Каркас приложения — панель вкладок, боковые панели и боковая панель уровня
// приложения (кнопки макета / краёв / утилит). Один блок ключей на регион
// каркаса. Источник истины — английский.
export const chrome = {
  tabBar: {
    protocolSerial: 'Последовательный порт',
    protocolCmd: 'Командная строка',
    fileServer: 'Файловый сервер',
    newSession: 'Новая сессия',
    notInstalled: 'Не установлено',
    closeTab: 'Закрыть вкладку',
    logViewer: 'Просмотр журналов',
    pingMonitor: 'Ping-мониторинг',

    interfaceTraffic: 'Трафик интерфейсов',
    saveToHostTree: 'Сохранить в дерево хостов…',
    fixedTerminalSize: 'Фиксированная ширина ({{cols}})',
  },
  appSidebar: {
    layout: {
      single: 'Одиночный (1x1)',
      splitVertical: 'Вертикальное разделение (1x2)',
      splitHorizontal: 'Горизонтальное разделение (2x1)',
      grid2x2: 'Сетка (2x2)',
      grid2x3: 'Сетка (2x3)',
      grid3x2: 'Сетка (3x2)',
    },
    edge: {
      left: 'Переключить левую боковую панель',
      right: 'Переключить правую боковую панель',
      top: 'Переключить верхнюю панель',
      bottom: 'Переключить нижнюю панель',
    },
    disableLineWrap: 'Отключить перенос строк',
    enableLineWrap: 'Включить перенос строк',
    newWindow: 'Новое окно',
    mcpConnected_one: "ИИ-приложение подключено (MCP)",
    mcpConnected_other: "Подключено ИИ-приложений: {{count}} (MCP)",
    help: 'Справка / документация',
    settings: 'Настройки',
  },
  dock: {
    tabs: 'Вкладки',
    shown: 'На экране',
    hidden: 'Скрытые',
    moreHidden: 'Ещё ({{count}})',
    filterPlaceholder: 'Фильтр вкладок',
    moveLeft: 'Вкладки слева',
    moveRight: 'Вкладки справа',
    moveTop: 'Вкладки сверху',
    moveBottom: 'Вкладки снизу',
    narrower: 'Сделать уже',
    lower: 'Сделать ниже',
    expand: 'Развернуть',
    dragHandle: 'Перетащите к другому краю, чтобы переместить',
    layoutMenu: 'Раскладка панелей',
    edgeMenu: 'Показать или скрыть полосы',
  },
  pane: {
    crashed: 'Сбой панели',
    label: 'Панель {{number}}',
    dropTabHere: 'Перетащите вкладку сюда',
  },
};
