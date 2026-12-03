# たんすと立ち絵の仕様

オーナーが家の iPhone アプリのカメラで、エージェントの立ち絵を重ねて写真を撮るための仕様です。記憶の中のたんすとポーズの案の形、sandbox の CLI `wardrobe`、在るべき在庫、描き手を決めます。

方針は [ADR-0092](adr/0092-keep-a-wardrobe-in-memory-and-wear-one-outfit.md)（たんすといまの服）、[ADR-0093](adr/0093-add-a-face-to-the-mood.md)（気分の顔）、[ADR-0094](adr/0094-grow-poses-in-one-list-written-by-the-backend.md)（ポーズの案と書き手）、[ADR-0095](adr/0095-keep-single-use-standing-pictures-in-the-house.md)（在庫）、[ADR-0096](adr/0096-draw-standing-pictures-in-the-sandbox-without-the-model.md)（描き手）、[ADR-0097](adr/0097-serve-the-camera-from-the-house.md)（カメラ）にあります。

口の形はそれぞれの仕様書にあります。

| 誰と誰の間 | 仕様書 |
| --- | --- |
| CLI・描き手と backend | [sandbox 向けの口の「たんすとポーズの案」「描き手」](sandbox-api.md#たんすとポーズの案) |
| 個人のページと backend | [UI 向けの API の「ポーズ」](ui-api.md#ポーズ) |
| 描き手と家 | [家の「立ち絵の在庫」](house.md#立ち絵の在庫) |
| アプリ・家の Web と家 | [家の「カメラ」](house.md#カメラ) と [「着替えの出来事」](house.md#着替えの出来事) |

型は `packages/contract` の `src/wardrobe.ts` と、各仕様書が指すファイルが正です。

## 言葉

| 言葉 | 意味 |
| --- | --- |
| たんす | エージェントが持つ服の一覧 |
| いまの服 | たんすの中で、いま着ている 1 着 |
| 気分の顔 | `mood` に添える、表情の 9 種の 1 つ |
| ポーズの案 | 立ち絵を描くときのポーズの一覧 |
| 見本 | 服またはポーズごとに 1 枚の固定の絵。写真には使わない |
| 立ち絵 | 写真に重ねる透過の絵。1 枚が全身・膝から上・バストアップの画像を持つ |
| 在庫 | 家が持つ、まだ消えていない立ち絵 |
| 描き手 | sandbox の中で立ち絵を描くプロセス |

## 記憶の中のファイル

どれも `/memory/avatar/` にあります。書くのは backend だけです（[ADR-0094](adr/0094-grow-poses-in-one-list-written-by-the-backend.md) の Decision 項 3）。エージェントは CLI で、オーナーは個人のページで、1 件ずつの操作を頼みます。

| ファイル | 中身 |
| --- | --- |
| `wardrobe.yaml` | たんすと、いまの服の印 |
| `wardrobe/<服の ID>.webp` | 服の見本 |
| `poses.yaml` | ポーズの案 |
| `poses/<ポーズの ID>.webp` | ポーズの見本 |
| `appearance.yaml` | 体の線、LoRA、`keep`、場面の例。服は持たない |

- ID は英小文字か数字で始まる、英小文字・数字・`-` の 40 文字以下です（`WARDROBE_ID`）。見本のファイル名にそのまま使います。
- 名前は 40 文字以下、タグ（`prompt`）は 1,000 文字以下の 1 行です。服は 50 着まで、ポーズは 50 個まで、指名できるポーズは 8 個までです。
- 見本は透過の WebP で、長辺 768 px 以下、512 KiB 以下です。見本の場所は ID から決まり、ファイルに書く欄はありません。見本が無い項目は、描き手が描くまで見本なしで出ます。
- backend は操作のたびにファイル全体を書き直します。知らない欄は残します。コメントは残りません。

### `wardrobe.yaml`

```yaml
wearing: suit
outfits:
  - id: suit
    name: 黒のパンツスーツ
    prompt: "black business suit, collared white shirt, black trousers, black pumps,"
  - id: knit
    name: 白いニットと茶のスカート
    prompt: "white knit sweater, brown long skirt, brown boots,"
```

- `wearing` は `outfits` にある ID です。服が 1 着も無いたんすでは `null` です。
- `prompt` は、体の線（`appearance.yaml` の `body`）の直後に置く服のタグです。色まで書きます。色を書かないと、絵ごとに色が変わります。
- 型は `WardrobeFile` です。

### `poses.yaml`

```yaml
poses:
  - id: wave
    name: 手を振る
    prompt: "standing, facing viewer, looking at viewer, waving, one hand raised,"
    by: self
  - id: peace
    name: ピースサイン
    prompt: "standing, facing viewer, looking at viewer, peace sign, v, hand beside face,"
    moods: [happy, laughing]
    named: true
    by: owner
  - id: run-away
    name: 走り去る後ろ姿
    prompt: "from behind, back view, facing away, running away, arms swinging, one foot off the ground,"
    faceless: true
    full_only: true
    named: true
    shape: square
    by: owner
```

| 欄 | 省いたとき | 中身 |
| --- | --- | --- |
| `id`・`name`・`prompt` | 省けない | ID、名前、ポーズのタグ（カメラの位置、体の向き、顔の向き、手足） |
| `moods` | どの気分でも使う | 合う気分の顔の一覧。`faceless` とは一緒に書けない |
| `faceless` | `false` | 顔が見えないポーズ。表情のタグを付けずに描き、どの気分のときも出せる |
| `full_only` | `false` | 全身だけ。膝から上とバストアップを作らない |
| `named` | `false` | 指名できる。カメラのポーズの一覧から呼べる。おまかせには出ない |
| `shape` | `portrait` | 画像の形。`portrait`（縦長）か `square`（正方形） |
| `by` | `self` | 足した人。`self`（エージェント）か `owner` |

型は `PosesFile` と `Pose` です。

### 読めない項目

- backend は、ファイルが YAML として読めないか、一番上の形が違うとき、操作を `409`（`wardrobe-unreadable`）で断ります。エージェントが手で直すか、履歴から戻します。
- 項目の 1 つが形に合わないとき（ID の形、欠けた欄、知らない表情、`faceless` と `moods` の両方）、その項目だけを無いものとして扱います。backend は status と一覧に出さず、描き手は描きません。ほかの項目は使えます。
- `wardrobe check` は、同じ規則でファイルを読み、使えない項目と理由を出します。

### 最初の 1 回の移し方

backend は起動のとき、`/memory/avatar/appearance.yaml` があれば、足りないファイルを 1 回だけ作ります（[backend.md の「たんすへの移し方」](backend.md#たんすへの移し方)）。在るファイルには触りません。

- `wardrobe.yaml` が無ければ、`appearance.yaml` の `outfit` と `outfitName` から、ID `outfit-1` の服を作り、`wearing` にします。`outfitName` が無ければ名前は `outfit-1` です。`outfit` が無ければ、服の無いたんすを作ります。`appearance.yaml` からは `outfit` と `outfitName` の欄だけを外し、ほかの行は変えません。
- `poses.yaml` が無ければ、基本のポーズ（リポジトリの `assets/avatars/poses.yaml`）を写します。
- 書いたファイルだけをコミットします。

リポジトリの基本のアバター（`assets/avatars/<名前>/`）は `wardrobe.yaml` を持ち、`appearance.yaml` に `outfit` を持ちません。自分のポーズを持たせたいアバターは `poses.yaml` も持てます。

## CLI `wardrobe`

`wardrobe` は sandbox の image に入ります。backend の [たんすとポーズの案の口](sandbox-api.md#たんすとポーズの案)を呼びます。ファイルは書きません。使い方は image の skill `wardrobe` にあります。

| CLI | 中身 |
| --- | --- |
| `wardrobe` または `wardrobe list` | たんすの服（ID、名前、タグ、見本の有無）と、いまの服の印 |
| `wardrobe wear <服の ID>` | 着替える |
| `wardrobe add --name <名前> --prompt <タグ> [--id <ID>] [--wear]` | 服を足す。`--wear` でそのまま着る |
| `wardrobe remove <服の ID>` | 服を消す。いまの服は消せない |
| `wardrobe pose list` | ポーズの案（ID、名前、タグ、印、足した人） |
| `wardrobe pose add --name <名前> --prompt <タグ> [--id <ID>] [--moods <顔>,<顔>… \| --faceless] [--full-only] [--named] [--shape portrait\|square]` | ポーズを足す |
| `wardrobe pose remove <ポーズの ID>` | ポーズを消す |
| `wardrobe check` | ファイルを読み、使えない項目と理由を出す |

- `--id` を省くと、backend が `outfit-<n>` または `pose-<n>`（使っていない最小の `n`）を付けます。
- 成功したら、変わった項目を 1 行で出します。例: `Wearing knit (白いニットと茶のスカート).`
- 引数が誤っているときは、通信せずに終了コード 2 で終わり、正しい形を 1 行で出します。backend が断ったとき（同じ ID がある、いまの服を消そうとした、上限）と通信に失敗したときは、理由を出して終了コード 1 で終わります。
- CLI に試し描きはありません。エージェントは `sdctl` で自分で描いて確かめます。

image の skill `self-portrait` は、服のタグを `wardrobe list` のいまの服から読みます。

## 在るべき在庫

描き手は、いまの服について、次の枚数の「まだ使っていない立ち絵」を家に持つことを目指します（[ADR-0095](adr/0095-keep-single-use-standing-pictures-in-the-house.md) の Decision 項 2）。

| 枠 | 既定の枚数 | 数える絵 |
| --- | --- | --- |
| 今の気分のおまかせ | 4 | いまの服、`slot: "pool"`、顔が今の気分の顔か、顔の無い絵 |
| ほかの気分のおまかせ | 顔ごとに 1 | いまの服、`slot: "pool"`、その顔 |
| 指名できるポーズ | ポーズごとに 1 | いまの服、`slot: "named"`、そのポーズ、顔が今の気分の顔（顔が見えないポーズは顔なし） |

- おまかせの枠は、指名の印の無いポーズから描きます。その顔に合うポーズ（`moods` に顔がある、`moods` が無い、または `faceless`）から、枠にまだ無いポーズを先に選びます。顔が見えないポーズは、今の気分の枠にだけ使います。
- 指名できるポーズの枠は、今の気分に合うポーズにだけ作ります。
- 合うポーズが 1 つも無い枠は描きません。
- 使った絵は数えません。使った絵があって枠が足りないとき、描けた新しい絵を届けるときに、同じ枠の使った絵のうち最も古い 1 枚を `replaces` に指定します。家は新しい絵を受け取るのと一緒に、その絵を消します。
- 描き手は、次の絵を家から消します。たんすに無い服の絵。一覧に無いポーズの絵。札が一覧と合わなくなった絵（指名の印、`faceless`、`full_only` が変わった）。いま着ていない服の使った絵。
- いま着ていない服の、まだ使っていない絵は残します。

## 描き手

描き手は sandbox のコンテナの中で、runner が本体のセッションとは別のプロセスとして動かします（[pod.md の「描き手」](pod.md#描き手)）。モデルを回さず、出来事を入れません。

### 待つものと、比べ方

描き手は 2 つの口で変化を待ちます。どちらかが変わるたびに、在るべき在庫と家の在庫を比べ直します。

| 待つ口 | 分かること |
| --- | --- |
| backend の [`GET /v1/drawer/work`](sandbox-api.md#描き手) | 気分の顔、たんすとポーズの案が変わったこと、試し描きの頼み |
| 家の [`GET /v1/agent/stock`](house.md#立ち絵の在庫) | 在庫、撮った・捨てたこと、カメラが開いているか、待っている指名のポーズ、描き直しの頼み |

たんす・ポーズの案・体の線・描画の既定は、`/memory/avatar/` の作業ツリーから読みます。描き手は、どの絵を描いている途中かを永続に持ちません。落ちたら、立ち上がり直して同じ比べをします。描きかけの絵は捨てます。

描き手は、たんす・ポーズの案・見本が変わるたびに [`PUT /v1/agent/wardrobe`](house.md#立ち絵の在庫) で家に知らせ、描いている間は [`PUT /v1/agent/stock/progress`](house.md#立ち絵の在庫) で状態を知らせます。

### 描く順

1. 試し描き。
2. カメラが開いていて、今の気分のおまかせに出せる絵（使った絵を含む）が 1 枚も無いときの、最初の 1 枚。
3. カメラが開いていて、オーナーが待っている指名のポーズ。
4. 見本の無い、いまの服の見本。
5. 今の気分のおまかせの残り。
6. 見本の無いポーズの見本。
7. 指名できるポーズ。
8. ほかの気分のおまかせ。

1 枚描くたびに順を見直します。

### 1 枚の描き方

値は下調べのもので、最初の値です。実装の作業単位が確かめて直し、この節を直します。

1. タグを組みます。`appearance.yaml` の `body` をそのまま、いまの服の `prompt`、ポーズの `prompt`、気分の顔のタグ（`faceless` なら付けない）、`full body, solo, simple background, grey background` の順です。
2. `sdctl txt2img` で描きます。描画の既定は `/memory/avatar/sdctl-params.yaml` です。大きさは `portrait` が 896×1152、`square` が 1024×1024 です。種は毎回変えます。
3. 背景を `isnet-anime` で切り抜きます。
4. マスクを確かめます。最上行の前景が 100 画素を超える絵（頭が切れている）、左右の端の列の前景が 50 画素を超える絵（手が切れている）、大きな塊が 2 つ以上ある絵（2 人描かれている）を弾きます。靴底が下端に接するだけの絵は通します。
5. 通った絵を `sdctl hires` で 1.5 倍にし、切り抜きと確かめをもう一度行います。
6. `full_only` でなければ、膝から上（頭の頂から人物の高さの 64% まで）とバストアップ（36% まで）を切り出します。上に人物の高さの 5% の余白を付け、幅は上げた手が入るまで広げます。それぞれ `sdctl hires` で高さ 1152 にし、切り抜きと確かめを行います。
7. 透過の PNG を家へ届けます。

気分の顔のタグの最初の値は次のとおりです。

| 顔 | タグ |
| --- | --- |
| `neutral` | `light smile` |
| `happy` | `smile, happy` |
| `laughing` | `laughing, open mouth, closed eyes` |
| `surprised` | `surprised, open mouth, wide-eyed` |
| `thinking` | `thinking, hand on own chin, looking away` |
| `worried` | `worried, furrowed brow` |
| `sad` | `sad, frown` |
| `sleepy` | `sleepy, half-closed eyes` |
| `angry` | `angry, pout` |

見本は、服なら顔が `neutral` で `standing, facing viewer, arms at sides` のポーズ、ポーズならいまの服と今の気分の顔で、手順 4 までを行い、長辺 768 px の WebP にして [backend に渡します](sandbox-api.md#たんすとポーズの案)。在庫には入れません。

### 描けなかったとき

- 確かめを通らなかった絵は、種を変えて描き直します。1 枚につき `PENELOPE_STOCK_ATTEMPTS` 回まで試し、通らなければその枠を `failed` として家に知らせ、次の枠へ進みます。
- `failed` の枠は、在るべき在庫が変わったとき、オーナーが描き直しを頼んだとき（家の `retries` が増えたとき）、30 分たったときに、もう一度試します。
- sd-webui に届かないとき（接続できない、`502`・`504`、120 秒で応答が無い）は、状態を `unavailable` にして家に知らせます。30 秒から倍にして最大 10 分まで待ち、試し直します。カメラが開くか試し描きが来たら、待ちを切り上げて試します。
- 家に届かないときは、描けた絵を手元に 1 枚だけ持ち、2 秒から倍にして最大 30 秒まで待って届け直します。その間は次を描きません。
- 家が `507`（`stock-full`）で断ったら、補充を止めます。在庫が変わったら比べ直します。

### 共有の sd-webui の使い方

- 1 度に出す要求は 1 つです。
- 描く順の 1〜3（オーナーが待っているもの）は、すぐに頼みます。
- 4 以降は、sd-webui の `GET /sdapi/v1/progress` で進行中の仕事が無いことを確かめてから始めます。仕事があれば 10 秒待って確かめ直します。1 枚描いたら 5 秒空けます。
- モデルは要求ごとに描画の既定で指定し、描いた後に戻しません。

### 設定

runner の環境変数です。

| 変数 | 既定 | 中身 |
| --- | --- | --- |
| `PENELOPE_DRAWER` | 家と `SDCTL_URL` の設定があれば動く | `off` で描き手を動かさない |
| `PENELOPE_STOCK_CURRENT_MOOD` | `4` | 今の気分のおまかせの枚数 |
| `PENELOPE_STOCK_OTHER_MOODS` | `1` | ほかの気分の顔ごとの枚数。`0` でほかの気分を描かない |
| `PENELOPE_STOCK_NAMED` | `1` | 指名できるポーズごとの枚数 |
| `PENELOPE_STOCK_ATTEMPTS` | `3` | 1 枚を描き直す回数の上限 |

既定の枚数では、指名できるポーズが 5 個のとき、いまの服の在庫は 4 + 8 + 5 = 17 枚です。

## 流れのまとめ

| きっかけ | 起きること |
| --- | --- |
| エージェントが `wardrobe wear` | backend が `wardrobe.yaml` を書いてコミットする。status のいまの服が変わる。家が写しの変化から着替えの 1 行を記録する。描き手が新しい服の在庫を描き始める |
| エージェントが `mood` で顔を変える | status の気分の顔が変わる。家はカメラに出す絵を新しい顔のものに替える。描き手は新しい顔を今の気分の枚数まで描く |
| オーナーが撮る | アプリが写した絵を家に知らせる。家が「使った」印を付ける。描き手が同じ枠を 1 枚描き、届いたら家が使った絵を消す |
| オーナーが捨てる | 家がその絵をすぐ消し、数を残す。描き手が同じ枠を 1 枚描く |
| ポーズを足す・消す | backend が `poses.yaml` を書いてコミットする。描き手が見本と、指名できるポーズなら 1 枚を描く。消したポーズの絵は描き手が家から消す |
| オーナーが試し描きを頼む | backend が頼みを持ち、描き手が先に描いて backend に返す。在庫には入らない |
