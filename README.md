# 문서

소설 등 창작 글을 쓰기 위한 문서 에디터입니다. React + Vite로 만든 웹앱이고, 휴대폰 홈 화면에 앱으로 설치(PWA)할 수 있습니다.

## 기능

- **홈 화면**: 작품 폴더, 즐겨찾기, 진행 상태(구상/초안/퇴고/완성), 검색, 정렬, 카드/목록 보기, 휴지통
- **에디터**: 큰 제목·소제목, 굵게/기울임/밑줄/취소선, 인용, 목록, 정렬, 장면 전환(＊＊＊), 집중 모드, 글자 크기·줄 간격
- **첨부**: 이미지(붙여넣기·끌어놓기 가능), 영상 파일, 링크, 유튜브·비메오·스포티파이 임베드(본문 안에서 재생)
- **글자수**: 공백 포함·제외, 원고지(200자) 매수, 어절·문단 수, 선택 영역 글자수, 목표 글자수 진행률
- **저장**: 브라우저의 IndexedDB에 자동 저장, 전체 백업(JSON) 내려받기·불러오기, 문서별 .txt/.html 내보내기

## 준비물

- [Node.js](https://nodejs.org/) 20.19 이상 (22 LTS 권장)
- [VS Code](https://code.visualstudio.com/)

## VS Code로 열고 실행하기

```bash
git clone https://github.com/bomvomsss/posting-list.git
cd posting-list
npm install
code .
```

- **실행**: VS Code에서 `Ctrl+Shift+B`(맥은 `Cmd+Shift+B`)를 누르거나 터미널에서 `npm run dev`를 실행하면 http://localhost:5173 이 열립니다. 코드를 고치면 화면이 바로 바뀝니다.
- **디버깅**: 왼쪽 「실행 및 디버그」에서 **크롬에서 문서 디버깅**을 고르고 F5를 누르면 중단점을 걸 수 있습니다.
- **배포용 빌드**: `npm run build` → `dist/` 폴더가 만들어집니다. `npm run preview`로 빌드 결과를 미리 볼 수 있습니다.

## 배포 (GitHub Pages)

`main` 브랜치에 올리면 GitHub Actions가 자동으로 빌드해서 배포합니다. 처음 한 번만 설정이 필요합니다.

1. GitHub 저장소의 **Settings → Pages**로 갑니다.
2. **Source**를 `GitHub Actions`로 바꿉니다.
3. **Actions** 탭에서 「Deploy to GitHub Pages」가 끝나면 `https://bomvomsss.github.io/posting-list/` 에서 열립니다.

휴대폰에서 이 주소를 열고 **홈 화면에 추가**(아이폰 사파리: 공유 → 홈 화면에 추가 / 안드로이드 크롬: 메뉴 → 앱 설치)하면 앱처럼 쓸 수 있습니다.

## 동기화 (Supabase)

1. Supabase의 **SQL Editor**에 `supabase/schema.sql` 내용을 붙여 넣고 실행합니다.
2. **Authentication → URL Configuration**에서 Site URL을 배포 주소로, Redirect URLs에 배포 주소와 `http://localhost:5173/`를 넣습니다.
3. 다른 프로젝트를 쓰려면 `src/lib/supabase.js`의 주소와 공개용 키를 바꿉니다. secret 키는 넣지 마세요.

## 알아 둘 점

- 로그인하지 않으면 글은 **그 브라우저 안에만** 저장됩니다. 로그인하면 Supabase에 동기화되어 다른 기기에서도 이어 쓸 수 있습니다.
- 두 기기에서 같은 글을 동시에 고치면 한쪽이 「다른 기기에서 쓴 버전」이라는 사본으로 남습니다.
- 만일에 대비해 홈 오른쪽 위 **백업** 버튼으로 가끔 전체 백업을 내려받아 두세요.
- Claude에서 쓰던 「글방」의 글도 같은 백업 파일로 옮겨 올 수 있습니다.

## 폴더 구성

```
├─ index.html                 앱이 붙는 HTML (Vite 시작점)
├─ public/                    그대로 복사되는 파일
│  ├─ sw.js                   오프라인 실행용 서비스 워커
│  ├─ manifest.webmanifest    홈 화면 설치 정보
│  └─ icon.svg                앱 아이콘
├─ src/
│  ├─ main.jsx                React 시작, 서비스 워커 등록
│  ├─ App.jsx                 저장소 연결, 문서·폴더 상태, 화면 전환(#home / #doc-아이디)
│  ├─ styles.css              전체 스타일 (밝은/어두운 테마)
│  ├─ components/
│  │  ├─ Home.jsx             홈 화면: 사이드바, 폴더, 검색·정렬, 문서 카드
│  │  ├─ Editor.jsx           에디터: 서식 도구, 첨부, 자동 저장, 글자수, 문서 설정
│  │  ├─ UI.jsx               대화상자·팝업 메뉴·알림
│  │  └─ Icon.jsx             아이콘
│  └─ lib/
│     ├─ storage.js           IndexedDB 저장소
│     ├─ supabase.js, sync.js, useSync.js  로그인과 기기 간 동기화
│     └─ util.js              글자수 계산, 임베드 처리, HTML 정리, 이미지 줄이기
├─ .github/workflows/deploy.yml  GitHub Pages 자동 배포
└─ .vscode/                   추천 확장, 실행·디버그 설정
```
