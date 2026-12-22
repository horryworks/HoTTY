// Notifications & overlays — transient app-level UI (error toasts, connecting
// overlay, update banner, crash fallback). English is the source of truth; values
// are byte-identical to the in-component literals they replace.
export const notifications = {
  enablePassword: {
    notSaved: "이 호스트에는 저장된 특권 비밀번호가 없습니다.",
    decryptFailed: "저장된 특권 비밀번호를 복호화할 수 없습니다.",
  },
  error: {
    dismiss: '오류 알림 닫기',
  },
  connecting: {
    label: '연결 중',
  },
  update: {
    titleAvailable: '새 버전 사용 가능: v{{version}}',
    prereleaseSuffix: ' (사전 릴리스)',
    running: '현재 v{{version}}을(를) 사용 중입니다',
    viewRelease: '버전 전환',
    dismiss: '닫기',
    dismissAria: '업데이트 알림 닫기',
  },
  // Toast text for logError() call sites. logError pushes into the error
  // notification store, so every literal handed to it is user-facing UI and
  // must be a key here rather than an inline string.
  errors: {
    iapVmPromptListen: 'VM 시작 확인을 수신하지 못했습니다',
    iapVmPromptRespond: 'VM 시작 확인에 응답하지 못했습니다',
    sshHostKeyListen: 'SSH 호스트 키 확인을 수신하지 못했습니다',
    trafficSettingsRestore: '트래픽 창 설정을 복원하지 못했습니다',
    trafficListener: '트래픽 이벤트를 수신하지 못했습니다',
    pingMonitorListener: 'Ping 모니터 이벤트를 수신하지 못했습니다',
    fileServerListener: '파일 서버 이벤트를 수신하지 못했습니다',
    credentialBatch: '{{label}} 자격 증명을 처리하지 못했습니다',
    hostTreeEncrypt: '자격 증명을 암호화하지 못했습니다 — 호스트 트리가 저장되지 않았습니다',
    credentialMigration: '자격 증명 마이그레이션에 실패했습니다',
    credentialPreload: '백그라운드 자격 증명 복호화에 실패했습니다',
    credentialSetEncrypt: '자격 증명 세트를 암호화하지 못했습니다 — 저장되지 않았습니다',
    sessionLoggingUpdate: '세션 로깅을 업데이트하지 못했습니다',
    sessionListener: '세션 이벤트를 수신하지 못했습니다',
    clipboardCopy: '선택 영역을 복사하지 못했습니다',
    unencodable: '전송하지 않음: {{encoding}}(으)로 표현할 수 없는 문자가 있습니다',
  },
  errorBoundary: {
    title: '문제가 발생했습니다',
    reload: '새로 고침',
    dismiss: '닫기',
  },
};
