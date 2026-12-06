# 형각 Case OX

형법각론 [Case] 판례 결론을 O/X로 익히는 개인용 정적 웹앱입니다. 계정과 서버는 없고, 풀이 기록·오답노트·설정은 이 브라우저의 `localStorage`에만 저장됩니다.

문항은 [`data/questions.json`](data/questions.json) 하나입니다. 과목 `hyeonggak-case-final`(형법각론 기말)에 정지문 127개, 오지문 135개가 있습니다. 각 정지문에는 짧은 판례 해설(`explanation`)과 출처(`source.togglePath`)가 있습니다.

화면과 출제 방식은 [ox-quiz](https://github.com/osh925/ox-quiz)를 따릅니다. 그 저장소와는 별개이며, 저장 키(`hyeonggak-ox.*`)와 캐시 이름(`hyeonggak-ox-v*`)도 겹치지 않습니다.

## 실행

```bash
node --test
python3 -m http.server 8080   # http://localhost:8080
```

`file://`로 열면 브라우저가 JSON 불러오기를 막습니다. 로컬에서는 웹 서버로 여세요.

## 푸는 법

- 범위 안의 정지문을 같은 확률로 고른 뒤, 50%는 그대로 냅니다(정답 O). 나머지 50%는 그 오지문 중 하나를 냅니다(정답 X). 숨긴 오지문은 빠지고, 남은 오지문이 없으면 정지문을 냅니다.
- 오지문을 O라고 해서 틀리면, 원래 정지문을 보여주고 바뀐 부분을 강조합니다. 변형 포인트는 접혀 있고, 강조할 글자가 없으면 펼칩니다.
- 맞히든 틀리든 피드백에 해설과 출처 경로가 나옵니다.
- 한 라운드는 10~20문항입니다. 기본은 15문항입니다. 세부 범위는 대단원·중단원(`section`)입니다.
- 제한 시간은 무제한, 10초, 30초입니다. 시간이 다 되면 오답입니다.
- **판례만 출제**를 켜면 `is_precedent`인 정지문만 나옵니다.
- 오답노트는 정지문 단위입니다. 오답노트 모드에서 2번 연속 맞히면 빠지고, 다시 틀리면 돌아옵니다. 삭제할 때 틀렸던 오지문을 숨길 수 있습니다.

데이터에 시험 범위(기말/중간)가 하나뿐이면 범위 선택 버튼은 숨깁니다. 과목을 더 넣으면 다시 나타납니다.

## 데이터

`data/questions.json`을 직접 고칩니다. docx에서 다시 만드는 도구는 없습니다. `schemaVersion`은 1이고, 정지문마다 `explanation`과 `source.caseToggleId` / `source.togglePath` / `source.notionUrl`이 있습니다.

## GitHub Pages

저장소 **Settings → Pages → Build and deployment** 에서 아래처럼 두면 됩니다.

- Source: **Deploy from a branch**
- Branch: **main**
- Folder: **/ (root)**

루트의 `.nojekyll` 때문에 Jekyll이 파일을 건드리지 않습니다. 배포되면 주소는 `https://osh925.github.io/hyeonggak-case-ox/` 입니다. 경로는 모두 상대 경로라서 프로젝트 사이트 루트에서 그대로 열립니다.

iPhone Safari에서는 공유 → 홈 화면에 추가, Chrome에서는 메뉴의 홈 화면 추가/앱 설치를 쓰면 됩니다. 앱 안 설치 버튼은 없습니다.
