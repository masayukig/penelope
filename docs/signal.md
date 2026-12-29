# Signal のプラグイン

receivers のプラグインの 1 つ。プラグインの共通の決まりは [receivers.md](receivers.md) にある。この文書は fork のパッチ（`patch/signal`）だけが持ち、上流の文書には書き足さない。

Signal の 1 対 1 の会話で許した相手の、また許したグループで誰もの、発言・ファイル・リアクションを受け、エージェントが返す道を持つ（[ADR-0040](adr/0040-signal-through-signal-cli-in-a-receivers-plugin-with-a-send-socket.md)）。`plugin` は `signal`、種類は接続。Signal には bot の API が無いので、配置がエージェントの番号で登録した [signal-cli](https://github.com/AsamK/signal-cli) を daemon として同じ Pod に置き、その JSON-RPC を Unix socket で使う。実装は `packages/receivers/src/plugins/signal.ts` にある。

## 設定

| `settings` の欄 | 既定 | 中身 |
| --- | --- | --- |
| `socket` | なし（必須） | signal-cli の JSON-RPC の Unix socket（`signal-cli daemon --socket <場所>`）。絶対パス |
| `account` | なし（必須） | エージェントの番号（E.164、`+81…`）。JSON-RPC の呼び出しごとに `account` として渡す（daemon が複数の番号を持つ形でも動く） |
| `senders` | なし（必須） | 受ける相手で、送ってよい相手。番号（E.164）か Signal の UUID の一覧。1 つ以上 |
| `groups` | `{}` | 受けて、送ってよいグループ。`{"<名前>": "<グループ ID>"}`。名前は英小文字・数字・`-` で 1〜32 文字（`-` で始まらない）で、`stream` と送り口の `group` になる。ID は signal-cli の `listGroups` の `id`（base64）。同じ ID を 2 度書くと起動しない |
| `names` | `[]` | エージェントの名前（2 文字以上）。グループの発言の本文にあれば `now` にする（下の「`delivery`」） |
| `send_socket` | なし | 送り口（下の「送り口」）を待ち受ける Unix socket。省けば送り口を持たない |
| `max_file_bytes` | `20971520`（20 MiB） | 取ってくるファイル 1 つの大きさの上限。1〜62914560（60 MiB）の整数 |
| `rpc_timeout_seconds` | `30` | JSON-RPC の 1 回の呼び出しを待つ秒数 |
| `typing_seconds` | `300` | 入力中の表示（下の「入力中」）を出し続ける上限の秒数。0〜3600。`0` なら出さない |

- signal-cli の daemon は `--receive-mode on-connection` で動かす。receivers がつないでいる間だけ受け、最後の接続が閉じると受けるのをやめる。receivers との間が切れている間の発言は Signal のサーバーに残り、つなぎ直したときに受ける。取りこぼしうるのは、signal-cli が受けて `receive` の知らせを押し出した後に、取り込み口が受けなかった出来事である（下の「接続」）。
- signal-cli の socket は、signal-cli と receivers のコンテナだけが mount する volume に置く。sandbox は mount しない（[ADR-0014](adr/0014-sandbox-loopback-left-open-and-pod-ports-on-unix-sockets.md)）。signal-cli の文書は JSON-RPC の口に認証を書いておらず、届けば番号の操作（送信・グループの操作・端末の追加など）を呼べるためである。同じ理由で `--http`・`--tcp` では待ち受けない（loopback から sandbox が届く）。

## 接続

- `socket` へつなぎ、1 行 1 つの JSON-RPC を話す。daemon が受けた発言は `receive` の知らせ（`params.envelope`）で届く。
- 切れた・つなげないときは、待ってからつなぎ直す。待ちは Slack の接続と同じく 1 秒から倍にし、5 分を上限にする。つながったら 1 秒に戻す。
- signal-cli の `receive` の知らせには、受けたと返す手順が無く、文書は送り直す仕組みを書いていない。取り込み口が受けなかった出来事は、受けるまで同じ待ちで送り直す。30 分送り直しても受けなければ、ログに書いて捨てる（既読も返さない）。
- 止めている間に届いた知らせも、1 回は取り込み口へ送る。止めるときに送れていなければ、ログに書いて捨てる。
- 取り込み口が発言を受けたら、相手に既読（`sendReceipt`、`type: read`）を送る。signal-cli は既定では配達の確認しか返さないためである。

## 出来事にするもの

| envelope | 出来事 |
| --- | --- |
| `dataMessage` の本文かファイルのあるもの | 発言 |
| `dataMessage.reaction` | リアクションの付け外し |
| ほか（`groups` に無いグループの発言、1 対 1 で `senders` にない相手、既読・入力中・`syncMessage`、本文もファイルも無いもの） | 捨てる |

- 1 対 1 は、相手の `sourceNumber` か `sourceUuid` が `senders` にあるかで見る（`sourceUuid` が `null` で届くことがあるため両方を見る）。
- `dataMessage.groupInfo.groupId` が `groups` にあるグループの発言は、**送り主を問わず**受ける（[ADR-0041](adr/0041-signal-groups-the-owner-allowed-received-from-every-member.md)）。グループの中の会話の流れを読めないと、加わるかどうかを決められないためである。
- Signal では、連絡先の誰かがエージェントを承認なしにグループへ足せる（受け側では防げない）。`groups` に無いグループの発言は捨てるだけで、足されたことは知らせない。「知らないグループを本人に聞き、断られたら抜けてブロックする」仕組みはまだ無い（下の「未決」）。

| 欄 | 作り方 |
| --- | --- |
| `id` | 1 対 1 は `<相手の番号（無ければ UUID）>/<発言の timestamp>`、グループは `group.<名前>/<送り主>/<発言の timestamp>`。リアクションはリアクションの発言の timestamp |
| `occurred_at` | 発言の timestamp の時刻 |
| `stream` | 1 対 1 は `dm.<番号の + を除いたもの>`（無ければ UUID）、グループは `group.<名前>` を「`stream` の写し方」で写したもの |
| `delivery` | 下の「`delivery`」 |
| `summary` | `Signal <名前>: <本文>`（グループは `Signal <グループの名前> <名前>: <本文>`。ファイルがあれば後ろに `(<数> file(s))`）、リアクションは `Signal <名前> reacted <絵文字>`（外したら `took off`）。`<名前>` は相手のプロフィールの名前、無ければ番号。改行と 200 文字の扱いは Alertmanager と同じ |

## `delivery`

- 1 対 1 の発言は `now`、リアクションはどこでも `batch`。
- グループの発言は、次のどれかなら `now`、ほかは `batch`（`batch` は backend の待ちの後にまとめて渡るので、会話が少し落ち着いてから読むことになる）。
  - エージェントへのメンション（`mentions[].number` が `account`。signal-cli は自分の番号を入れる）
  - エージェントの発言の引用（`quote.authorNumber` が `account`）
  - 本文に `names` のどれかがある（NFKC・小文字・カタカナをひらがなにして、部分一致。別の人や別の言葉に当たることもある）
  - エージェントがそのグループに送った後 10 分以内の発言か、グループの直前の発言がエージェントのものであるときの次の発言（何時間後でも）。覚えはメモリだけで、立ち上がり直すと消える

`payload`（型は `SignalPayload`）:

| 欄 | 中身 |
| --- | --- |
| `type` | `message` か `reaction` |
| `from` | `number`・`uuid`・`name`（あるものだけ） |
| `group` | グループのときだけ。`name`（設定の名前）と `title`（Signal のグループ名。signal-cli が渡したときだけ） |
| `mentions_me` | グループでエージェントへのメンションがあれば `true` |
| `own` | 送り口からグループに送ったエージェント自身の発言なら `true`（下の「送り口」） |
| `timestamp` | Signal の発言の時刻（ミリ秒）。リアクションと引用はこれで指す |
| `text` | 本文（あるときだけ） |
| `quote` | 引用した返事のとき、引用元の `timestamp` と `text`。グループでは引用元の送り主 `author`（番号か UUID）と、エージェントの発言なら `mine: true` |
| `files` | 付いたファイル。1 件は `name`・`mimetype`・`size`・`attached` |
| `reaction` | `emoji`・`target_timestamp`・`removed` |

- 本文のメンションの印（U+FFFC）は `@<名前>` にする。エージェントへのものは `@you`、名前の分からない相手は `@someone`。

- 発言は `payload.text` を持つので、配置がこの有効化の `source` を backend の `PENELOPE_INLINE_SOURCES` に書けば、本文がそのままターンに載る（[events.md](events.md) の「`inline`」）。添付の画像も画像として載る。
- ファイルは `getAttachment` で取り、出来事の添付として送る。上限を超えるもの、合わせて 60 MiB を超えるもの、取れなかったものは `attached` を `false` にする。種類は問わない。

## 入力中

- 取り込み口が受けた `now` の発言のうち、1 対 1 の発言と、グループでエージェントへのメンションかエージェントの発言の引用を含むものに、その会話の入力中を出す（JSON-RPC `sendTyping`、1 対 1 は `recipient: [<相手>]`、グループは `groupId: [<ID>]`）。グループで名前（`names`）を含むだけの発言や、自分の投稿に続く発言は `now` で届くが、入力中は出さない（返事をするとは限らないため）。
- 1 対 1 の `<相手>` は、その発言を通した `senders` の書き方（番号か UUID）にする。送り口の `to` も `senders` の書き方なので、`senders` を UUID で書いても、返事で入力中が止まる。
- Signal のアプリは最後の入力中から 15 秒ほどで表示を消すので、10 秒ごとに送り直す。
- 止めるのは、送り口がその会話に送れたとき（届いた発言で表示は消えるので、止める知らせは送らない）と、`typing_seconds` が過ぎたとき（`stop: true` を送る）。receivers の止まるときは送り直しをやめるだけにする。
- receivers にはターンが見えない。ここでは**返事を送らずに終わったターンでも、`typing_seconds` まで入力中が出続ける**。途中の発言（「確かめています」など）を送ると、その後も作業が続いていても表示は消える。ターンの終わりを receivers に知らせる道ができたら、そこで止める（未決）。
- `sendTyping` が断られたら `cannot send typing (…)` をログに書くだけで、発言の扱いは変えない。
- signal-cli の設定で入力中の表示を切っている番号では、`sendTyping` は何も送らずに成功を返す（signal-cli の master、AsamK/signal-cli#2173）。

## 送り口

`send_socket` があれば、そこで HTTP を待ち受ける。sandbox は mount せず、Sentinel が登録の `upstream: unix://<send_socket>` で届ける（backend の sandbox 向けの口と同じ形。[sentinel-config.md](sentinel-config.md) の「上流」）。sandbox からの要求は Sentinel を通り、記録に残る。

| 要求 | 中身 |
| --- | --- |
| `POST /v1/send` | form（`multipart/form-data` か urlencoded）。`text`、宛先は `to`（`senders` の 1 つ）か `group`（`groups` の名前）のどちらか（両方省けば `senders` の最初）、`file`（何度でも）、引用して返すなら `quote_timestamp` と `quote_author`（両方）。上限 64 MiB |

| 応答 | 意味 |
| --- | --- |
| `200` | `{"timestamp": <送った発言の Signal の時刻>}` |
| `400` | form でない、本文もファイルも無い、`to` と `group` の両方がある、`quote_` の 2 つの片方だけか形が違う |
| `403` | `to` が `senders` に無い、`group` が `groups` に無い |
| `502` | signal-cli が断った、Signal が受けなかった（1 対 1 は `results` に `SUCCESS` でないものがある、グループはメンバーの誰も `SUCCESS` でない） |
| `503` | signal-cli につながっていない |

- 本文は末尾の空白と改行を除いて `send` の `message` に、ファイルは `data:<種類>;filename=<名前>;base64,…` の形で `attachments` に入れる。グループは `groupId`、引用は `quoteTimestamp`・`quoteAuthor` で渡す。
  - `<名前>` はパーセントエンコードする（`encodeURIComponent`）。signal-cli は data URI の引数の値を URL デコードするので、そのままだと `%` は壊れ、`+` は空白になる。
  - `<種類>` は form のファイルの `Content-Type` の `type/subtype`（`;` から後の引数は落とす）。それが無いか `application/octet-stream` なら、名前の拡張子（`png`・`jpg`・`jpeg`・`gif`・`webp`・`mp4`・`mov`・`m4a`・`ogg`・`pdf`）から決め、どれでもなければ `application/octet-stream` のまま。curl の `-F file=@x.webp` は WebP や MP4 を `application/octet-stream` で送り、そのまま渡すと Signal は画像や動画でなくファイルとして見せるためである。
- グループに送れたら、その発言を `own: true` の出来事（`batch`）としてそのグループの `stream` に入れる。Signal は自分の送った発言を受信として返さないので、そうしないとグループの記録にエージェントの発言が残らない（Slack のエージェント自身の発言と同じ扱い）。取り込み口が受けなければ、受けた envelope と同じ規則で渡し直す（送り直しはせず、応答は 200 のまま）。1 対 1 の返事は入れない。
- 応答の body は `{error}` の JSON。ログは `send status=<番号>` だけで、本文と宛先は書かない。
- 使い方は配置の skill `signal` にある（image の skill `signal` は 1 対 1 だけ）。

## ログ

前に `receivers: connection=<name> ` が付く。本文・番号・名前は書かない。

| 行 | いつ |
| --- | --- |
| `connected`・`connection error (<code>)`・`connecting again in <秒>s` | つないだ・切れた |
| `envelope events=<数> dropped=<数>`（受けたら `taken=true`、止めるときに送れなければ `taken=false (stopping)`、30 分受けられずに捨てたら `dropped=1 taken=false (refused for 30 minutes, <回数> tries)`） | envelope 1 つごと |
| `own post events=1 dropped=<数> taken=false (…)`（括弧の中は envelope と同じ） | グループに送れた自分の発言を取り込み口が受けなかった |
| `cannot fetch a file (…)`・`cannot send a read receipt (…)`・`cannot send typing (…)` | JSON-RPC が断られた |
| `send status=<番号>` | 送り口の要求 1 つごと |

## 未決

- エージェントからのリアクション、編集・削除の扱い。
- ターンの終わりで入力中を止めること（上の「入力中」）。
- 知らないグループに足されたときに本人に聞き、断られたら抜けてブロックすること。いまは `groups` に無いグループを黙って捨てる。
- グループへの投稿の判定と本人の承認。penelope には投稿の判定が無く（ADR-0033）、Sentinel の ask（ADR-0005）もまだ無いので、グループへの送り口は判定も承認も通さずに送る。

## Pod の中

[pod.md](pod.md) の表に、Signal のプラグインを使う配置だけ次が足される。

- Signal の送り口の socket（emptyDir）。読み書きするのは Sentinel と receivers だけで、sandbox と backend は mount しない。
- receivers は、TCP の口に加えて、Signal の送り口を Unix socket で待ち受ける（上の「送り口」）。
- image の skill `signal` は 1 対 1 だけを書いている。グループの使い方は配置の skill で渡す。
