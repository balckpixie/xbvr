# Git ブランチ運用マニュアル  
GitHubを使用して、ローカルのVSCodeで開発を行います

Git環境はこちらです  
Fork元(upstream)： https://github.com/xbapps/xbvr.git  
Fork先(origin)： https://github.com/balckpixie/xbvr.git

使用するブランチの代表的なものはこちら  
- `master`  
- `develop`  
- `develop-integration`  
- `feature/機能名`（※開発する機能ごとに作成）

想定するブランチ運用はこちら  
- **master** は常に本家（`upstream/master`）の最新状態と完全一致（`--ff-only`）させる  
- **develop** は Fork元の最新 `master` と `develop-integration` の安定版を統合するブランチ  
- **develop-integration** は複数 `feature` を統合し動作検証を行う開発統合用ブランチ  
- 個別機能開発は新たに **`feature/機能名`** ブランチを作成して行う  
- 開発完了した `feature/機能名` は `develop-integration` にマージされ動作検証を行う  
- 動作検証が完了したら `develop-integration` から `develop` へマージを行う（D2）  
- 1か月に1度（または本家更新時）、`master` の更新差分を `develop` にマージする（M2）  
- **F6〜F8の流れ:**  
  - M2の `master` 同期後、`develop-integration` に最新の `develop` を取り込んで追従更新する（F6）  
  - 新規機能開発は更新済みの `develop-integration` から新規 `feature` ブランチを作成して開始する（F7〜F8）  

---

## ブランチ一覧と説明

| ブランチ名            | 役割・用途                                                                                  | 備考                                                     |
|-----------------------|---------------------------------------------------------------------------------------------|----------------------------------------------------------|
| `master`              | Forkリポジトリの安定版ブランチ。本家 (`upstream/master`) の内容を常に同期する                  | 独自コミットは入れず、`--ff-only` で同期する             |
| `develop`             | Fork元 `master` と `develop-integration` の安定版をマージする統合用ブランチ                  | D2・M2 の統合先。コンフリクト解消・最終確認を行う        |
| `develop-integration` | 複数の `feature` を統合し動作検証・調整を行う開発統合ブランチ                                | `feature` ブランチのマージ先。動作確認後 `develop` へ反映 |
| `feature/機能名`      | 個別機能開発用ブランチ。`develop-integration` にマージし動作検証を行う                       | 開発単位ごとに作成                                        |

---

## フロー図
```mermaid
gitGraph
  commit id: "U1 本家 (upstream/master) 最新取得"
  branch master
  checkout master
  commit id: "M1 Fork master 同期 (--ff-only)"
  branch develop
  checkout develop
  commit id: "D1 develop 基準"
  branch develop-integration
  checkout develop-integration
  commit id: "F1 develop-integration 基準"
  branch feature/feature1
  checkout feature/feature1
  commit id: "F2 機能開発開始"
  commit id: "F3 機能開発中"
  commit id: "F4 機能開発完了"
  checkout develop-integration
  merge feature/feature1 id: "F5 develop-integrationへマージ"
  checkout develop
  merge develop-integration id: "D2 developへマージ"
  checkout master
  commit id: "M2 月1回 master更新同期"
  checkout develop
  merge master id: "D3 develop 最新化 (upstream取込)"
  checkout develop-integration
  merge develop id: "F6 develop-integrationをdevelopで更新"
  branch feature/feature2_func2
  checkout feature/feature2_func2
  commit id: "F7 機能追加開始"
  commit id: "F8 機能追加中"
```

---

## 1. Git運用ステップ一覧

| ステップID | 内容                                         | 作業内容説明                                                              | 備考           |
|------------|----------------------------------------------|---------------------------------------------------------------------------|----------------|
| Step 0     | 初回リモート準備（`upstream` 登録）          | 本家リポジトリを `upstream` として登録し、全リモート情報を取得する         | 初回のみ       |
| U1         | 本家 (`upstream/master`) 最新取得            | 本家リポジトリの最新変更を取得する                                        | 下記コマンド参照 |
| M1         | Fork `master` 同期                           | Forkの `master` を `--ff-only` で本家と完全一致させる                     | 同上           |
| D1         | `develop` 基準コミット                       | `develop` ブランチに `master` の最新を反映する                            | 下記コマンド参照 |
| F1         | `develop-integration` 基準コミット           | `develop-integration` ブランチを最新の `develop` に同期する               | 下記コマンド参照 |
| F2〜F4     | 個別機能ブランチ (`feature/xxx`) 開発        | 個別機能ブランチで開発・コミットを行う                                    | 下記コマンド参照 |
| F5         | `feature/xxx` → `develop-integration` マージ | 完了した機能ブランチを `develop-integration` に統合し動作検証を行う        | 下記コマンド参照 |
| D2         | `develop-integration` → `develop` マージ     | 動作検証済みの変更を `develop` に反映する（先に自分の変更を確定）          | 下記コマンド参照 |
| M2         | 月1回 `master` → `develop` マージ            | 本家同期後、`master` の更新差分を `develop` に取り込みコンフリクト解消する | 下記コマンド参照 |
| F6         | `develop` → `develop-integration` 追従更新   | M2後の最新 `develop` を `develop-integration` に取り込み、基準を更新する   | 下記コマンド参照 |
| F7〜F8     | M2後の新規機能ブランチ (`feature/xxx`) 開発  | 更新済み `develop-integration` を基準に新しい機能開発を行う                | 下記コマンド参照 |

---

## 2. Gitコマンド例一覧

### Step 0: 初回準備（`upstream` が未登録の場合のみ）
```bash
git remote add upstream https://github.com/xbapps/xbvr.git
git fetch --all
```

### 通常運用 & 本家（upstream）マージ手順
```bash
# U1, M1（本家の最新を取得し、Forkのmasterを完全一致させる）
git fetch upstream
git checkout master
git merge --ff-only upstream/master
git push origin master

# D1（初期または基準更新時）
git checkout -b develop origin/develop   # ローカルに develop が無い初回のみ
# 2回目以降は: git checkout develop && git pull origin develop
git merge --no-ff master
git push origin develop

# F1（develop-integration を最新の develop に同期）
git checkout develop-integration
git merge develop
git push origin develop-integration

# F2〜F4（個別機能開発）
git checkout -b feature/機能名
# （機能開発・コミット作業）

# F5（機能ブランチを develop-integration へ統合・動作検証）
git checkout develop-integration
git pull origin develop-integration
git merge --no-ff feature/機能名
git push origin develop-integration

# D2（検証済みの develop-integration を develop へ反映）
git checkout develop
git pull origin develop
git merge --no-ff develop-integration
git push origin develop

# M2（本家 master の更新差分を develop へ取り込む）
git checkout develop
git merge --no-ff master
# ※ コンフリクトが出た場合はここで解消し、ビルド・テスト確認を行う
git push origin develop

# F6（M2後の最新 develop を develop-integration へ取り込み追従更新）
git checkout develop-integration
git merge develop
git push origin develop-integration

# F7〜F8（更新済み develop-integration から新規機能ブランチ作成）
git checkout -b feature/新機能名 develop-integration
# （新規機能開発・コミット作業）
```

> 既存の `feature/xxx` ブランチをそのまま継続開発する場合は、そのブランチ上で以下を実行して本家の更新を取り込みます。
> ```bash
> git checkout feature/継続中の機能名
> git merge develop-integration
> ```

---

## 3. コンフリクトを減らす運用のコツ

- **`master` には独自コミットを入れない**: 常に `git merge --ff-only upstream/master` で更新することで、余計なマージコミットや履歴のねじれを防ぎます。
- **先に自分の変更（D2）を確定させてから本家（M2）を取り込む**: 変更範囲が明確になり、コンフリクト解消とロールバックが容易になります。
- **本家の更新規模が大きい場合**: 直接 `develop` でマージせず、作業用ブランチ（例: `sync/upstream-YYYYMM`）を切ってマージ・ビルド確認してから `develop` へ取り込むと安全です。
  ```bash
  git checkout -b sync/upstream-202612 develop
  git merge --no-ff master
  # コンフリクト解消・ビルド/テスト確認
  git checkout develop
  git merge --no-ff sync/upstream-202612
  git push origin develop
  ```
