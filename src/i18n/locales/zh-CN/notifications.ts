// Notifications & overlays — transient app-level UI (error toasts, connecting
// overlay, update banner, crash fallback). English is the source of truth; values
// are byte-identical to the in-component literals they replace.
export const notifications = {
  enablePassword: {
    notSaved: "此主机未保存特权密码。",
    decryptFailed: "无法解密已保存的特权密码。",
  },
  error: {
    dismiss: '关闭错误通知',
  },
  connecting: {
    label: '正在连接到',
  },
  update: {
    titleAvailable: '有新版本可用：v{{version}}',
    prereleaseSuffix: '（预发布）',
    running: '您当前运行的是 v{{version}}',
    viewRelease: '切换版本',
    dismiss: '关闭',
    dismissAria: '关闭更新通知',
  },
  // Toast text for logError() call sites. logError pushes into the error
  // notification store, so every literal handed to it is user-facing UI and
  // must be a key here rather than an inline string.
  errors: {
    iapVmPromptListen: '无法接收虚拟机启动提示',
    iapVmPromptRespond: '无法响应虚拟机启动提示',
    sshHostKeyListen: '无法接收 SSH 主机密钥提示',
    trafficSettingsRestore: '无法恢复流量面板设置',
    trafficListener: '无法接收流量事件',
    pingMonitorListener: '无法接收 Ping 监视器事件',
    fileServerListener: '无法接收文件服务器事件',
    credentialBatch: '无法处理 {{label}} 凭据',
    hostTreeEncrypt: '无法加密凭据 — 主机树未保存',
    credentialMigration: '凭据迁移失败',
    credentialPreload: '后台凭据解密失败',
    credentialSetEncrypt: '无法加密凭据集 — 未保存',
    sessionLoggingUpdate: '无法更新会话日志记录',
    sessionListener: '无法接收会话事件',
    clipboardCopy: '无法复制所选内容',
    unencodable: '未发送：文本中含有 {{encoding}} 无法表示的字符',
  },
  errorBoundary: {
    title: '出现了问题',
    reload: '重新加载',
    dismiss: '关闭',
  },
};
