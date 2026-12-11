// App chrome — tab bar, sidebars, and the app-level sidebar (layout / edge /
// utility buttons). One key block per chrome region. English is the source of
// truth; values are byte-identical to the in-component literals they replace.
export const chrome = {
  tabBar: {
    protocolSerial: '串口',
    protocolCmd: '命令提示符',
    fileServer: '文件服务器',
    newSession: '新建会话',
    notInstalled: '未安装',
    closeTab: '关闭标签页',
    logViewer: '日志查看器',
    pingMonitor: 'Ping 监控',

    interfaceTraffic: '接口流量',
    saveToHostTree: '保存到主机树…',
    fixedTerminalSize: '固定宽度 ({{cols}})',
  },
  appSidebar: {
    layout: {
      single: '单窗格 (1x1)',
      splitVertical: '垂直拆分 (1x2)',
      splitHorizontal: '水平拆分 (2x1)',
      grid2x2: '网格 (2x2)',
      grid2x3: '网格 (2x3)',
      grid3x2: '网格 (3x2)',
    },
    edge: {
      left: '切换左侧边栏',
      right: '切换右侧边栏',
      top: '切换顶栏',
      bottom: '切换底栏',
    },
    disableLineWrap: '禁用自动换行',
    enableLineWrap: '启用自动换行',
    newWindow: '新建窗口',
    mcpConnected_one: "AI 应用已连接（MCP）",
    mcpConnected_other: "已连接 {{count}} 个 AI 应用（MCP）",
    help: '帮助 / 文档',
    settings: '设置',
  },
  dock: {
    tabs: '标签',
    shown: '显示中',
    hidden: '隐藏',
    moreHidden: '其他 {{count}}',
    filterPlaceholder: '筛选标签',
    moveLeft: '将标签放在左侧',
    moveRight: '将标签放在右侧',
    moveTop: '将标签放在顶部',
    moveBottom: '将标签放在底部',
    narrower: '变窄',
    lower: '变矮',
    expand: '展开',
    dragHandle: '拖到其他边缘以移动',
    layoutMenu: '窗格布局',
    edgeMenu: '切换边栏',
  },
  pane: {
    crashed: '窗格已崩溃',
    label: '窗格 {{number}}',
    dropTabHere: '将标签页拖放到此处',
  },
};
