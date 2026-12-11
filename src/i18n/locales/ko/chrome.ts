// App chrome — tab bar, sidebars, and the app-level sidebar (layout / edge /
// utility buttons). One key block per chrome region. English is the source of
// truth; values are byte-identical to the in-component literals they replace.
export const chrome = {
  tabBar: {
    protocolSerial: '시리얼',
    protocolCmd: '명령 프롬프트',
    fileServer: '파일 서버',
    newSession: '새 세션',
    notInstalled: '설치되지 않음',
    closeTab: '탭 닫기',
    logViewer: '로그 뷰어',
    pingMonitor: 'Ping 모니터',

    interfaceTraffic: '인터페이스 트래픽',
    saveToHostTree: '호스트 트리에 저장…',
    fixedTerminalSize: '너비 고정 ({{cols}})',
  },
  appSidebar: {
    layout: {
      single: '단일 (1x1)',
      splitVertical: '세로 분할 (1x2)',
      splitHorizontal: '가로 분할 (2x1)',
      grid2x2: '그리드 (2x2)',
      grid2x3: '그리드 (2x3)',
      grid3x2: '그리드 (3x2)',
    },
    edge: {
      left: '왼쪽 사이드바 전환',
      right: '오른쪽 사이드바 전환',
      top: '상단 바 전환',
      bottom: '하단 바 전환',
    },
    disableLineWrap: '줄 바꿈 사용 안 함',
    enableLineWrap: '줄 바꿈 사용',
    newWindow: '새 창',
    mcpConnected_one: "AI 앱 연결됨 (MCP)",
    mcpConnected_other: "AI 앱 {{count}}개 연결됨 (MCP)",
    help: '도움말 / 문서',
    settings: '설정',
  },
  dock: {
    tabs: '탭',
    shown: '표시 중',
    hidden: '숨김',
    moreHidden: '{{count}}개 더',
    filterPlaceholder: '탭 필터',
    moveLeft: '탭을 왼쪽에 두기',
    moveRight: '탭을 오른쪽에 두기',
    moveTop: '탭을 위쪽에 두기',
    moveBottom: '탭을 아래쪽에 두기',
    narrower: '좁게',
    lower: '낮게',
    expand: '넓게',
    dragHandle: '다른 가장자리로 끌어 이동',
    layoutMenu: '창 배치',
    edgeMenu: '바 표시 전환',
  },
  pane: {
    crashed: '창이 충돌했습니다',
    label: '창 {{number}}',
    dropTabHere: '여기에 탭 놓기',
  },
};
