# read-along-tracker

将当前转写与英语参考句对齐，返回与参考句一一对应的逐词状态。

## 安装

```bash
npm install read-along-tracker
```

```js
import { trackSentence } from 'read-along-tracker'

const session = trackSentence('Please close the door.')
const live = session.update('Please close the door.')
const done = session.finish()
```

`update(transcript)` 用整段转写重新对齐。分段识别时，传入累计后的全文。

## 返回值

实测：`This is a small house.`，转写 `THIS IS A VERY SMALL HOUSE`，`finish` 后：

```js
{
  words: [
    { text: 'This', status: 'matched' },
    { text: 'is', status: 'matched' },
    { text: 'a', status: 'matched' },
    { text: 'small', status: 'matched' },
    { text: 'house.', status: 'matched' }
  ],
  extras: [{ text: 'very', at: 3 }]
}
```

同一批录音里，`Please close the door.` 听成 `PLEASE BANANA` 时没有多读：`close` 为 `{ status: 'preview', heard: 'banana', unclear: true }`，`the` 和 `door.` 仍是 `pending`，`extras` 为 `[]`。

`words` 与参考句等长。`status` 为 `pending`、`preview`、`matched`、`missed`、`wrong`。`heard` 只在替换时出现。

`extras` 为多读的词。`at` 是间隙：小于 `words.length` 时位于该词之前，等于 `words.length` 时位于整句之后。上面的 `very` 在 `small` 之前。句尾多读时 `at` 等于 `words.length`，例如 `Please close the door blah` 稳定后为 `[{ text: 'blah', at: 4, unclear: true }]`。

`unclear` 只出现在没对上的那个词或多读上。

`preview` 表示该词尚未稳定。`missed` 与 `wrong` 在后续词匹配成功，或调用 `finish` 后确定。重复、停顿和重读不记为 `wrong`。

`finish` 固定当前结果。此后 `update` 不再改变它。

## 开发

```bash
npm test
npm run fetch-runtime
npm start
```

打开 <http://127.0.0.1:4173>。`fetch-runtime` 将 sherpa-onnx v1.12.22 英文流式模型下载到 `runtime/`，约 180 MB。加载时另需约 512 MB 内存。

[MIT](LICENSE)
